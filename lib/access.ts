// 👉 Who can reach which tab. Adding a tab? Add it to ROLE_ACCESS for the roles that
// need it, and to GRANTABLE_TABS so an admin can tick it for one person. A tab left
// out stays owners only: proxy.ts denies anything this file doesn't allow.
// No server imports here, so the nav and the admin panel can use it in the browser.

// Levels, like Escor: Crew and Manager. Owners get everything.
export const ROLES = [
  { key: 'owner', label: 'Owner', blurb: 'Everything.' },
  { key: 'manager', label: 'Manager', blurb: 'Runs the shop: roster, OT and attendance, suppliers and orders, stock count, bills, sales dashboard.' },
  { key: 'crew', label: 'Crew', blurb: 'Clock in, scan bills, claims & MC, their own tasks, schedule and documents.' },
] as const
export const LEVELS = ROLES.filter(r => r.key !== 'owner')
export const levelName = (role: string) => ROLES.find(r => r.key === role)?.label ?? 'Crew'

export type Role = (typeof ROLES)[number]['key']
export type Level = 'edit' | 'view'
export type AccessUser = { role: string; extra_tabs: string[] }

const ROLE_ACCESS: Record<Exclude<Role, 'owner'>, Record<string, Level>> = {
  crew: {},
  // Escor's manager: roster + OT + attendance, suppliers/orders/stock/bills, the sales
  // dashboard. Shift times and the shop pin stay owner-only inside /team.
  manager: {
    '/': 'edit', '/reports': 'edit', '/overview': 'edit', '/team': 'edit', '/count': 'edit',
    '/suppliers': 'edit', '/stock': 'edit', '/approvals': 'edit',
  },
}

// Tabs an admin can tick for one person on top of their role. Admin is left out
// on purpose: only the Owner role reaches the admin panel.
export const GRANTABLE_TABS = [
  { href: '/', label: 'Dashboard' },
  { href: '/report', label: 'Daily Report' },
  { href: '/flr', label: 'FLR Report' },
  { href: '/cogs', label: 'COGS Report' },
  { href: '/mgmt', label: 'Management Report' },
  { href: '/content', label: 'Content' },
  { href: '/tasks', label: 'Tasks' },
  { href: '/approvals', label: 'Approvals' },
  { href: '/employees', label: 'AI Employees' },
  { href: '/vault', label: 'Vault' },
  { href: '/suppliers', label: 'Suppliers' },
  { href: '/stock', label: 'Stock' },
  { href: '/count', label: 'Stock count' },
  { href: '/people', label: 'Team list' },
  { href: '/team', label: 'Roster & clock history' },
  { href: '/scan', label: 'Scan invoices' },
  { href: '/docs', label: 'Doc Center' },
  { href: '/chat', label: 'Chat' },
  { href: '/hr', label: 'Leave' },
  // Module tabs still being built. They sit last so nobody lands on a page that
  // doesn't exist yet. Move each one up when its tab is merged.
  { href: '/marketing', label: 'Marketing' },
  { href: '/crm', label: 'CRM' },
]

// Pages every logged-in person gets, whatever their level (Crew and up).
// /hr is open to everyone because lib/hr/guard.ts decides record by record who sees
// what there (their own leave).
// /me is their own page (profile, schedule, attendance, claims & MC, report a problem).
// /scan and /docs: every crew may snap a bill (owners approve) and upload their own documents.
// /hr (leave) is left out for now: owners only until leave is launched to the team.
const EVERYONE = ['/account', '/clock', '/chat', '/tasks', '/me', '/scan', '/docs', '/hub']

// The first part of a path, so /hr/leave follows the rule for /hr.
const tabOf = (path: string) => '/' + (path.split('/')[1] ?? '')

export function accessLevel(user: AccessUser, path: string): Level | null {
  if (user.role === 'owner') return 'edit'
  const tab = tabOf(path)
  if (EVERYONE.includes(tab)) return 'edit'
  if (user.extra_tabs.includes(tab)) return 'edit'
  return ROLE_ACCESS[user.role as keyof typeof ROLE_ACCESS]?.[tab] ?? null
}

// Tabs the team sees as "Coming soon" until launch. Owners use them as normal.
// To launch one, take it out of this list.
export const COMING_SOON = ['/hr', '/chat']
export const isComingSoon = (user: AccessUser, href: string) => user.role !== 'owner' && COMING_SOON.includes(tabOf(href))

// Links for owners only. The HR pages stay open to supervisors through the HR tab, so
// this hides the shortcut from the menu rather than blocking the page.
const OWNER_LINKS = ['/hr/leave']
// Clocking in is for staff, so owners don't get it.
export const showsTab = (user: AccessUser, href: string) => {
  if (!accessLevel(user, href)) return false
  return user.role === 'owner' ? href !== '/clock' : !OWNER_LINKS.includes(href)
}

// Where someone lands after login: crew go straight to clock in, everyone else to
// the Dashboard if they have it, otherwise their first tab. /account always works, so
// nobody ends up on a dead page.
export function homeFor(user: AccessUser): string {
  if (user.role !== 'owner') return '/clock' // crew and managers land on Home (the clock)
  const first = GRANTABLE_TABS.find(t => accessLevel(user, t.href))
  return first ? first.href : '/account'
}
