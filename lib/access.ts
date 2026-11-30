// 👉 Who can reach which tab. Adding a tab? Add it to ROLE_ACCESS for the roles that
// need it, and to GRANTABLE_TABS so an admin can tick it for one person. A tab left
// out stays owners only: proxy.ts denies anything this file doesn't allow.
// No server imports here, so the nav and the admin panel can use it in the browser.

export const ROLES = [
  { key: 'owner', label: 'Owner' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'sales', label: 'Sales' },
  { key: 'ops', label: 'Ops/Stock' },
  { key: 'staff', label: 'Staff' },
] as const

export type Role = (typeof ROLES)[number]['key']
export type Level = 'edit' | 'view'
export type AccessUser = { role: string; extra_tabs: string[] }

const ROLE_ACCESS: Record<Exclude<Role, 'owner'>, Record<string, Level>> = {
  marketing: {
    '/marketing': 'edit',
    '/content': 'edit',
    '/crm': 'view',
    '/tasks': 'edit',
  },
  sales: { '/crm': 'edit', '/tasks': 'edit' },
  ops: { '/suppliers': 'edit', '/stock': 'edit', '/count': 'edit', '/vault': 'edit', '/tasks': 'edit' },
  // Staff only clock in and out. Anything more is ticked for them one by one in Admin.
  staff: {},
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
  { href: '/scan', label: 'Scan invoices' },
  { href: '/docs', label: 'Doc Center' },
  { href: '/chat', label: 'Chat' },
  { href: '/hr', label: 'HR (leave)' },
  // Module tabs still being built. They sit last so nobody lands on a page that
  // doesn't exist yet. Move each one up when its tab is merged.
  { href: '/marketing', label: 'Marketing' },
  { href: '/crm', label: 'CRM' },
]

// Pages every logged-in person gets, whatever their role.
// /hr is open to everyone because lib/hr/guard.ts decides record by record who sees
// what there.
const EVERYONE = ['/account', '/scan', '/clock', '/chat', '/tasks', '/hr']

// What every Staff login gets without any ticks.
const STAFF_BASE = ['/account', '/clock']

// The first part of a path, so /hr/leave follows the rule for /hr.
const tabOf = (path: string) => '/' + (path.split('/')[1] ?? '')

export function accessLevel(user: AccessUser, path: string): Level | null {
  if (user.role === 'owner') return 'edit'
  const tab = tabOf(path)
  // Staff get only their account and clock in by default; other roles get the EVERYONE pages.
  if ((user.role === 'staff' ? STAFF_BASE : EVERYONE).includes(tab)) return 'edit'
  if (user.extra_tabs.includes(tab)) return 'edit'
  return ROLE_ACCESS[user.role as keyof typeof ROLE_ACCESS]?.[tab] ?? null
}

// Links for owners only. The HR pages stay open to supervisors through the HR tab, so
// this hides the shortcut from the menu rather than blocking the page.
const OWNER_LINKS = ['/hr/leave', '/hr/people']
// Clocking in is for staff, so owners don't get it.
export const showsTab = (user: AccessUser, href: string) => {
  if (!accessLevel(user, href)) return false
  return user.role === 'owner' ? href !== '/clock' : !OWNER_LINKS.includes(href)
}

// Where someone lands after login: staff go straight to clock in, everyone else to
// the Dashboard if they have it, otherwise their first tab. /account always works, so
// nobody ends up on a dead page.
export function homeFor(user: AccessUser): string {
  if (user.role === 'staff') return '/clock'
  const first = GRANTABLE_TABS.find(t => accessLevel(user, t.href))
  return first ? first.href : '/account'
}
