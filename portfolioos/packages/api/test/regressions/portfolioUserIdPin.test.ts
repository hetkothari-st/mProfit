import { describe, it, expect, afterEach } from 'vitest';
import { createTestScope, prisma, type TestScope } from '../helpers/db.js';
import { runAsSystem } from '../../src/lib/requestContext.js';

/**
 * `portfolio_access` WITH CHECK admits a write when the caller is an
 * OWNER/CONTRIBUTOR of the row's family, without looking at who `userId` is.
 * At the database level a contributor could therefore plant a portfolio in any
 * user's account (insert), or hand one over (update `userId`). No API route
 * lets a client choose `userId`, so this was defence in depth only; these
 * tests keep the database as the second line.
 */

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function scope(label: string): Promise<TestScope> {
  const s = await createTestScope(label);
  cleanups.push(s.cleanup);
  return s;
}

async function household(owner: TestScope, contrib: TestScope): Promise<string> {
  const id = await runAsSystem(async () => {
    const fam = await prisma.family.create({ data: { name: 'Pin Household', createdById: owner.userId } });
    await prisma.familyMember.create({ data: { familyId: fam.id, userId: owner.userId, role: 'OWNER', status: 'ACTIVE' } });
    await prisma.familyMember.create({ data: { familyId: fam.id, userId: contrib.userId, role: 'CONTRIBUTOR', status: 'ACTIVE' } });
    return fam.id;
  });
  cleanups.push(async () => {
    await runAsSystem(async () => {
      await prisma.portfolio.deleteMany({ where: { familyId: id } });
      await prisma.familyMember.deleteMany({ where: { familyId: id } });
      await prisma.family.delete({ where: { id } });
    });
  });
  return id;
}

describe('Portfolio userId is pinned for family writes', () => {
  it('contributor cannot insert a family portfolio owned by another user', async () => {
    const owner = await scope('pin-owner');
    const contrib = await scope('pin-contrib');
    const victim = await scope('pin-victim');
    const familyId = await household(owner, contrib);

    await expect(
      contrib.runAs(() =>
        prisma.portfolio.create({
          data: { userId: victim.userId, familyId, name: 'planted', currency: 'INR', type: 'INVESTMENT' },
        }),
      ),
    ).rejects.toThrow();
  });

  it('contributor can still insert a family portfolio under own userId', async () => {
    const owner = await scope('pin-owner2');
    const contrib = await scope('pin-contrib2');
    const familyId = await household(owner, contrib);

    const row = await contrib.runAs(() =>
      prisma.portfolio.create({
        data: { userId: contrib.userId, familyId, name: 'mine', currency: 'INR', type: 'INVESTMENT' },
      }),
    );
    expect(row.userId).toBe(contrib.userId);
  });

  it('contributor cannot reassign a family portfolio to another user', async () => {
    const owner = await scope('pin-owner3');
    const contrib = await scope('pin-contrib3');
    const victim = await scope('pin-victim3');
    const familyId = await household(owner, contrib);
    const mine = await contrib.runAs(() =>
      prisma.portfolio.create({
        data: { userId: contrib.userId, familyId, name: 'mine', currency: 'INR', type: 'INVESTMENT' },
      }),
    );

    await expect(
      contrib.runAs(() => prisma.portfolio.update({ where: { id: mine.id }, data: { userId: victim.userId } })),
    ).rejects.toThrow();
  });

  it('owner can still edit a member\'s shared portfolio (userId unchanged)', async () => {
    const owner = await scope('pin-owner4');
    const contrib = await scope('pin-contrib4');
    const familyId = await household(owner, contrib);
    const theirs = await contrib.runAs(() =>
      prisma.portfolio.create({
        data: { userId: contrib.userId, familyId, name: 'theirs', currency: 'INR', type: 'INVESTMENT' },
      }),
    );

    const edited = await owner.runAs(() =>
      prisma.portfolio.update({ where: { id: theirs.id }, data: { name: 'renamed' } }),
    );
    expect(edited.name).toBe('renamed');
    expect(edited.userId).toBe(contrib.userId);
  });
});
