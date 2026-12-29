import type { FamilyPerson } from './useItemPrivacy';

/** Checkboxes for "who besides me". Controlled; the parent decides when to save. */
export function PeoplePicker({
  people,
  value,
  onChange,
  disabled,
  tone = 'default',
}: {
  people: FamilyPerson[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  tone?: 'default' | 'onDark';
}) {
  if (people.length === 0) {
    return <p className={tone === 'onDark' ? 'text-xs text-white/70' : 'text-xs text-muted-foreground'}>No one else is in your family yet.</p>;
  }
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="People who can see this">
      {people.map((p) => (
        <li key={p.userId}>
          <label className={`inline-flex items-center gap-1.5 text-xs ${tone === 'onDark' ? 'text-white' : ''}`}>
            <input
              type="checkbox"
              className="h-3.5 w-3.5"
              checked={value.includes(p.userId)}
              disabled={disabled}
              onChange={() => toggle(p.userId)}
            />
            {p.name}
          </label>
        </li>
      ))}
    </ul>
  );
}
