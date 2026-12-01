/**
 * One-liners shown by the "i" button next to a section or feature: what it is,
 * what it does, and why it helps. Keep every line to one short sentence.
 * Page-level entries are attached automatically by route (see ROUTE_INFO);
 * feature-level entries are placed next to a heading with <FeatureInfo id="..." />.
 */
export interface FeatureInfoEntry {
  title: string;
  what: string;
  does: string;
  helps: string;
}

const e = (title: string, what: string, does: string, helps: string): FeatureInfoEntry => ({ title, what, does, helps });

export const FEATURE_INFO = {
  // ── Pages ──────────────────────────────────────────────────────────────
  'page.dashboard': e('Dashboard', 'Your whole financial picture on one screen.', 'Pulls net worth, health score, alerts, debts and tax into one view.', 'Shows what needs attention without opening every section.'),
  'page.analytics': e('Analytics', 'Charts and ratios for your portfolio.', 'Breaks down returns, allocation, cash flow and tax over any period.', 'Shows what is driving your results and where to improve.'),
  'page.portfolios': e('Portfolios', 'Groups of holdings, such as by goal or person.', 'Lets you create, share and compare portfolios and family groups.', 'Keeps different goals separate while still seeing the total.'),
  'page.family': e('Family', 'One household view across people you manage.', 'Combines each member’s wealth, goals and protection, with per-member sharing.', 'Gives the whole family one clear picture without mixing privacy.'),
  'page.income': e('Income', 'Your recurring income sources.', 'Records salary, rent and other income and totals them per month.', 'Feeds your health score and tells you how much you can safely invest.'),
  'page.health': e('Portfolio Score', 'A score for your overall financial health.', 'Grades six areas such as emergency fund, debt, insurance and goals.', 'Shows your weakest area so you know what to fix first.'),
  'page.act': e('Act on it', 'Timed suggestions you can act on.', 'Lists moves like trimming an over-weight holding, with a reason and a date.', 'Turns analysis into clear next steps and tracks what you did.'),
  'page.advisor': e('Advisor', 'Ranked, explained moves for your portfolio.', 'Compares your holdings with your risk profile and target allocation.', 'Shows what to change, and why, before you decide yourself.'),
  'page.hidden': e('Hidden costs', 'Fees and charges taken from your money each year.', 'Adds up expense ratios, trade charges, exit loads and bank fees.', 'Shows what you pay without a bill, so you can cut it.'),
  'page.transactions': e('Transactions', 'Every buy, sell, dividend and SIP you have recorded.', 'Lets you search, filter, add, edit and export transactions.', 'Keeps the numbers behind your holdings and tax correct.'),
  'page.cashflows': e('Cash Activity', 'Money moving in and out of your accounts.', 'Lists deposits, withdrawals and expenses with their sources.', 'Shows where your money goes each month.'),
  'page.bank': e('Bank Accounts', 'Your savings, current and salary accounts.', 'Tracks balances, IFSC, nominees and linked cards in one place.', 'Gives a quick view of cash and what your family can find.'),
  'page.stocks': e('Stocks', 'Your equity holdings across portfolios.', 'Shows quantity, cost, price, profit and loss for each company.', 'Tells you how each stock is doing against what you paid.'),
  'page.fo': e('Futures & Options', 'Your derivatives positions and profits.', 'Tracks open and closed positions, expiry dates and tax figures.', 'Keeps risky trades visible and your tax report ready.'),
  'page.mf': e('Mutual Funds', 'Your mutual fund holdings.', 'Imports statements, prices funds by NAV and shows returns.', 'Shows which funds earn their keep and which lag.'),
  'page.bonds': e('Bonds', 'Bonds and government securities.', 'Tracks coupons, maturity and value for each holding.', 'Helps you plan cash flow from fixed-income assets.'),
  'page.fds': e('FDs & RDs', 'Fixed and recurring deposits.', 'Tracks principal, rate, interest earned and maturity dates.', 'Warns you before maturity so money is not left idle.'),
  'page.gold': e('Gold & Silver', 'Physical and paper gold and silver.', 'Values your metal at live rates by purity and weight.', 'Shows what your gold is worth today, not when you bought it.'),
  'page.crypto': e('Crypto', 'Your digital asset holdings.', 'Shows live prices, cost, profit and loss for each coin.', 'Keeps volatile holdings visible alongside everything else.'),
  'page.forex': e('Forex', 'Foreign currency balances and trades.', 'Shows live rates and converts your foreign holdings to rupees.', 'Tells you the rupee value of money held abroad.'),
  'page.pf': e('PPF & EPF', 'Your provident fund balances.', 'Records contributions and interest for PPF and EPF accounts.', 'Counts your long-term retirement savings in net worth.'),
  'page.nps': e('NPS', 'Your National Pension System account.', 'Tracks contributions, value and returns.', 'Shows how your retirement corpus is building up.'),
  'page.po': e('Post Office', 'Post office savings schemes.', 'Tracks NSC, KVP, SCSS, SSY and similar schemes to maturity.', 'Shows guaranteed returns and when each scheme pays out.'),
  'page.realestate': e('Real Estate', 'Properties you own.', 'Records value, cost, location and documents for each property.', 'Shows how much of your wealth sits in property.'),
  'page.rental': e('Rental', 'Properties you rent out.', 'Tracks tenants, rent due, receipts and expenses.', 'Shows who has paid and what you earn after costs.'),
  'page.vehicles': e('Vehicles', 'Your cars and bikes.', 'Keeps insurance, PUC and fitness expiry dates and challans.', 'Reminds you before documents lapse.'),
  'page.insurance': e('Insurance', 'Your policies and cover.', 'Stores policies, premiums, nominees and claims in one place.', 'Shows gaps in cover and what to do when you must claim.'),
  'page.loans': e('Loans', 'Money you owe and money you have lent.', 'Tracks EMIs, interest, balance and repayments.', 'Shows true debt and how fast it is shrinking.'),
  'page.cards': e('Credit Cards', 'Your cards, bills and limits.', 'Tracks outstanding, due dates and how much limit you use.', 'Helps you avoid late fees and high utilisation.'),
  'page.others': e('Other Assets', 'Anything that does not fit elsewhere.', 'Lets you add custom assets with a value.', 'Makes your net worth complete.'),
  'page.goals': e('Goals', 'Things you are saving for.', 'Tracks progress against each target and date, adjusted for inflation.', 'Shows whether you are on track and what to change.'),
  'page.inflation': e('Personal inflation', 'How fast your own costs rise.', 'Weights official price data by what you actually spend.', 'Gives a more honest rate than the headline figure for planning.'),
  'page.safe': e('Safe to invest', 'A monthly SIP sized for your leanest month.', 'Subtracts fixed costs and a spending buffer from your lean income.', 'Sets an amount you can keep investing without ever pausing.'),
  'page.will': e('Will Maker', 'A simple will under Indian law.', 'Guides you through people, assets and shares, then makes a PDF.', 'Gets your wishes written down before you need them.'),
  'page.legacy': e('Succession', 'A plan for who sees your finances.', 'Shares information with nominees after a set period of inactivity.', 'Makes sure your family is never left in the dark.'),
  'page.tax': e('Tax Planning', 'Your capital gains and tax position.', 'Works out gains, harvesting options and schedules for filing.', 'Helps you pay less tax and file with confidence.'),
  'page.reports': e('Reports', 'Downloadable statements and tax reports.', 'Produces capital gains, XIRR, holdings and tax files.', 'Gives you ready papers for filing and your adviser.'),
  'page.import': e('Import', 'Bring in data from files.', 'Reads contract notes, statements and spreadsheets.', 'Saves typing and keeps your holdings accurate.'),
  'page.connectors': e('Broker Connectors', 'Links to your brokers.', 'Syncs trades and holdings automatically.', 'Keeps your portfolio current without manual entry.'),
  'page.cas': e('Consolidated Account Statement', 'One statement of your funds and demat holdings.', 'Requests CAS from CAMS, KFintech, NSDL or CDSL.', 'Brings every fund and share into one place quickly.'),
  'page.accounting': e('Accounting', 'Double-entry books for your records.', 'Keeps accounts, vouchers, ledger and statements.', 'Gives accountant-grade records of your finances.'),
  'page.split': e('Split Expenses', 'Shared costs with friends and trips.', 'Tracks who paid, who owes and settles up.', 'Keeps group spending fair and clear.'),
  'page.emi': e('EMI Calculator', 'A loan planner.', 'Works out EMI, prepayments, rate changes, fees and tax benefit.', 'Shows the true cost of a loan before you take it.'),
  'page.documents': e('Documents', 'Your papers, sorted automatically.', 'Reads dropped files and files them by person and type.', 'Finds any document fast when you need it.'),
  'page.alerts': e('Alerts & Reminders', 'Everything that needs your attention.', 'Collects due dates, expiries and overdue items.', 'Stops missed payments and lapsed policies.'),
  'page.settings': e('Settings', 'Your profile and preferences.', 'Edits your details, security and how the app behaves.', 'Keeps the app personal and secure.'),
  'page.ingestion': e('Email ingestion', 'Reads financial emails you choose.', 'Turns bank and broker alerts into reviewable entries.', 'Fills your records automatically from your inbox.'),
  'page.aiconnectors': e('AI connectors', 'Lets AI tools read your data.', 'Gives approved assistants limited access.', 'Lets you ask your own AI about your money.'),
  'page.ca': e('Client books', 'Books you keep for your clients.', 'Opens each client’s accounts, returns and documents.', 'Runs a practice from one workspace.'),
  'page.cabilling': e('Billing', 'Invoices to your clients.', 'Creates invoices and marks them paid.', 'Tracks what clients owe you.'),
  'page.castaff': e('Staff', 'Your team members.', 'Invites staff and limits them to assigned clients.', 'Lets a team work without seeing everything.'),

  // ── Dashboard features ────────────────────────────────────────────────
  'dash.networth': e('Net worth', 'Everything you own, added up.', 'Combines investments, bank balances and property in one figure.', 'Gives the single number to track your progress.'),
  'dash.health': e('Financial health score', 'A grade for your money habits.', 'Scores emergency fund, debt, insurance and more out of 100.', 'Points to the area that most needs work.'),
  'dash.alerts': e('Alerts', 'Items that need action.', 'Lists overdue EMIs, rent and expiring cover.', 'Lets you fix problems before they cost money.'),
  'dash.liabilities': e('Loans & credit cards', 'What you owe.', 'Totals loans and card balances, EMIs and interest paid.', 'Shows your net worth after debts.'),
  'dash.trend': e('Net worth over time', 'How your wealth has moved.', 'Plots your net worth across months.', 'Shows whether you are building wealth steadily.'),
  'dash.tax': e('Tax this year', 'Your tax so far.', 'Estimates tax on gains and income for the year.', 'Shows what to set aside before filing.'),
  'dash.fx': e('Foreign currency', 'Your foreign money in rupees.', 'Shows live rates and the value of foreign holdings.', 'Keeps overseas assets visible.'),
  'dash.hiddencost': e('Hidden costs', 'Fees you pay without noticing.', 'Estimates yearly charges across your holdings.', 'Shows what switching could save.'),
  'dash.breakdown': e('Net worth breakdown', 'Where your wealth sits.', 'Splits net worth by asset type with shares.', 'Shows if you rely too much on one asset.'),
  'dash.topholdings': e('Top holdings', 'Your largest positions.', 'Ranks holdings by current value.', 'Shows where concentration risk lies.'),
  'dash.value': e('Portfolio value over time', 'Your investments through time.', 'Plots value against what you invested.', 'Shows how much growth is your gain.'),
  'dash.recent': e('Recent transactions', 'Your latest activity.', 'Lists the newest buys, sells and income.', 'Helps you spot mistakes early.'),

  // ── Detail pages ──────────────────────────────────────────────────────
  'detail.portfolio': e('Portfolio', 'One portfolio and everything in it.', 'Shows its value, profit, holdings and allocation.', 'Lets you judge this goal or person’s money on its own.'),
  'detail.group': e('Portfolio group', 'Several portfolios viewed together.', 'Combines their value and holdings in one place.', 'Gives a family-wide or goal-wide total.'),
  'detail.bank': e('Bank account', 'One account in full.', 'Shows balance, IFSC, branch, holder and nominee, with quick edits.', 'Keeps the details your family would need in one place.'),
  'detail.card': e('Credit card', 'One card and its bills.', 'Shows limit, outstanding, utilisation, due date and statements.', 'Helps you pay on time and keep utilisation low.'),
  'detail.fd': e('Fixed deposit', 'One deposit in detail.', 'Shows rate, term progress, interest earned and maturity value.', 'Tells you what it will pay and when.'),
  'detail.gold': e('Gold or silver item', 'One metal holding.', 'Values it at live rates by weight and purity, with history.', 'Shows what it is worth today against what you paid.'),
  'detail.crypto': e('Crypto holding', 'One coin you hold.', 'Shows live value, cost, profit and each transaction.', 'Tells you how this coin has done for you.'),
  'detail.po': e('Post office scheme', 'One scheme in detail.', 'Shows rate, term, interest earned, maturity value and payouts.', 'Helps you plan when the money comes back.'),
  'detail.loan': e('Loan', 'One loan you owe.', 'Shows balance, interest, EMIs, prepayment impact and tax benefit.', 'Helps you see how to clear it faster and cheaper.'),
  'detail.loangiven': e('Loan given', 'Money you lent to someone.', 'Tracks repayments, what is still owed and proof documents.', 'Keeps a clear record so the loan is never disputed.'),
  'detail.insurance': e('Insurance policy', 'One policy in detail.', 'Shows cover, premiums, nominees, claims and what it covers.', 'Keeps everything ready for renewals and claims.'),
  'detail.fund': e('Mutual fund scheme', 'One fund, with its record.', 'Shows returns, risk, cost and how it compares with similar funds.', 'Helps you decide whether to hold, add or switch.'),
  'detail.vehicle': e('Vehicle', 'One vehicle’s papers and dates.', 'Tracks insurance, PUC, fitness and tax expiry, plus challans.', 'Reminds you before anything lapses.'),
  'detail.property': e('Property', 'One property you own.', 'Shows value, cost, location, photos and documents.', 'Keeps its papers and worth in one place.'),
  'detail.rental': e('Rental property', 'A property you let out.', 'Tracks tenancies, monthly rent due, receipts and expenses.', 'Shows who has paid and what you actually earn.'),
  'detail.tenant': e('Tenant khata', 'A tenant’s rent ledger.', 'Lists rent due, payments received and the balance.', 'Shows exactly what a tenant owes.'),
  'detail.member': e('Family member', 'One member’s finances.', 'Shows what they have shared with you: assets, goals and cover.', 'Lets you support them without seeing what they keep private.'),
  'detail.splitgroup': e('Expense group', 'A group that shares costs.', 'Lists expenses, balances and who owes whom.', 'Makes settling up quick and fair.'),
  'detail.expense': e('Shared expense', 'One shared cost.', 'Shows who paid and how it is split, with receipts and comments.', 'Keeps the split clear and disputes rare.'),
  'detail.friend': e('Friend balance', 'What you and one person owe.', 'Adds every shared expense across your groups.', 'Shows one number to settle.'),
  'detail.willstep': e('Will Maker step', 'One step of your will.', 'Collects the details this part of the will needs.', 'Builds a complete will, one small step at a time.'),
  'detail.willsign': e('Sign and store', 'The last step of your will.', 'Explains how to sign it and stores a copy.', 'Makes sure the will is valid and easy to find.'),
  'detail.clientbooks': e('Client workspace', 'One client’s books.', 'Opens their accounts, vouchers, reports and documents.', 'Lets you do the work inside the limits they set.'),

  // ── Sub-pages ─────────────────────────────────────────────────────────
  'sub.mfanalysis': e('Portfolio analysis', 'How your funds behave together.', 'Checks overlap, cost, risk and score across your funds.', 'Shows where to trim, switch or add.'),
  'sub.coverage': e('Coverage check', 'A check on whether your cover is enough.', 'Compares your cover with income, debt and family.', 'Shows the gap before a claim does.'),
  'sub.emergency': e('Family insurance sheet', 'All policies on one page.', 'Lists insurers, numbers, nominees and contacts.', 'Gives your family what they need in an emergency.'),
  'sub.inshelp': e('Help and rights', 'Your rights as a policyholder.', 'Explains claims, grace periods and complaints.', 'Helps you act when an insurer pushes back.'),
  'sub.vehvalue': e('Vehicle valuation', 'What your vehicle is worth.', 'Estimates market value from make, year and use.', 'Helps with selling, insuring and net worth.'),
  'sub.failures': e('Ingestion failures', 'Imports that did not work.', 'Lists failed rows with the reason and a retry.', 'Lets you fix gaps instead of losing data.'),
  'sub.review': e('Review ingestion', 'Emails waiting for your check.', 'Lets you approve or reject parsed entries.', 'Keeps wrong data out of your records.'),
  'sub.senders': e('Monitored senders', 'Who we read emails from.', 'Lists the senders you allowed and their status.', 'Keeps reading limited to what you chose.'),
  'sub.corpactions': e('Corporate actions', 'Splits, bonuses and mergers.', 'Applies them to the affected holdings.', 'Keeps quantity and cost right after a company event.'),
  'sub.loanrates': e('Loan rates', 'Market loan rates we compare against.', 'Holds the rates used by loan checks.', 'Lets you see when a better rate exists.'),
  'sub.access': e('Account access', 'Who can see your books.', 'Controls what advisers or accountants can view or edit.', 'Keeps your data in your hands.'),
  'sub.support': e('Support requests', 'Your help requests.', 'Shows each request and its status.', 'Lets you follow up without repeating yourself.'),
  'sub.splitsettings': e('Split settings', 'Preferences for shared expenses.', 'Sets defaults like currency and categories.', 'Saves setup time on every new expense.'),
  'sub.pfextension': e('Browser extension', 'Fetches PF data from your browser.', 'Reads your EPFO passbook with your permission.', 'Brings balances in without typing.'),
  'sub.mfscore': e('Fund score method', 'How funds are scored.', 'Explains each factor and its weight.', 'Shows why a fund got its grade.'),
} as const satisfies Record<string, FeatureInfoEntry>;

export type FeatureInfoKey = keyof typeof FEATURE_INFO;

/** Route → page entry, so every page header gets its "i" without editing each page. */
export const ROUTE_INFO: Record<string, FeatureInfoKey> = {
  '/dashboard': 'page.dashboard', '/analytics': 'page.analytics', '/portfolios': 'page.portfolios', '/family': 'page.family',
  '/income': 'page.income', '/health-score': 'page.health', '/act-on-it': 'page.act', '/advisor': 'page.advisor',
  '/hidden-costs': 'page.hidden', '/transactions': 'page.transactions', '/cashflows': 'page.cashflows',
  '/bank-accounts': 'page.bank', '/stocks': 'page.stocks', '/fo': 'page.fo', '/mutual-funds': 'page.mf', '/bonds': 'page.bonds',
  '/fds': 'page.fds', '/gold': 'page.gold', '/crypto': 'page.crypto', '/forex': 'page.forex', '/provident-fund': 'page.pf',
  '/nps': 'page.nps', '/post-office': 'page.po', '/real-estate': 'page.realestate', '/rental': 'page.rental',
  '/vehicles': 'page.vehicles', '/insurance': 'page.insurance', '/loans': 'page.loans', '/credit-cards': 'page.cards',
  '/others': 'page.others', '/goals': 'page.goals', '/personal-inflation': 'page.inflation', '/safe-to-invest': 'page.safe',
  '/will': 'page.will', '/legacy': 'page.legacy', '/tax': 'page.tax', '/reports': 'page.reports', '/import': 'page.import',
  '/connectors': 'page.connectors', '/cas': 'page.cas', '/accounting': 'page.accounting', '/split': 'page.split',
  '/emi': 'page.emi', '/documents': 'page.documents', '/alerts': 'page.alerts', '/settings': 'page.settings',
  '/ingestion': 'page.ingestion', '/settings/ai-connectors': 'page.aiconnectors', '/ca': 'page.ca',
  '/ca/billing': 'page.cabilling', '/ca/staff': 'page.castaff',
  '/mutual-funds/analysis': 'sub.mfanalysis', '/insurance/coverage': 'sub.coverage', '/insurance/emergency-sheet': 'sub.emergency',
  '/insurance/help': 'sub.inshelp', '/vehicles/value': 'sub.vehvalue', '/import/failures': 'sub.failures',
  '/ingestion/history': 'sub.review', '/ingestion/senders': 'sub.senders', '/settings/corporate-actions': 'sub.corpactions',
  '/settings/loan-rates': 'sub.loanrates', '/settings/professional-access': 'sub.access', '/settings/support': 'sub.support',
  '/split/settings': 'sub.splitsettings', '/provident-fund/extension': 'sub.pfextension', '/methodology/mf-score': 'sub.mfscore',
};
