import { Banknote, ReceiptText, ScanLine } from 'lucide-react'
import type { QuickAction } from './QuickSheet'

// 👉 Every section, grouped for the laptop side menu (and the phone "More" sheet).
//    Adding a tab? Add ONE line here, an icon in icons.tsx, say who can reach it in
//    lib/access.ts (until you do, it's owners only), and create app/<name>/page.tsx.
//    The report pages (Daily, FLR, COGS, Management, Subscriptions) live under Reports.
export const NAV_GROUPS: { label: string; tabs: { href: string; label: string }[] }[] = [
  { label: 'Main', tabs: [
    { href: '/', label: 'Home' },
    { href: '/reports', label: 'Reports' },
    { href: '/approvals', label: 'Approvals' },
    { href: '/tasks', label: 'Tasks' },
  ] },
  { label: 'Team', tabs: [
    { href: '/people', label: 'Team' },
    { href: '/team', label: 'Roster' },
    { href: '/clock', label: 'Clock in' },
    { href: '/team/history', label: 'Clock history' },
    { href: '/hr', label: 'Leave' },
    { href: '/claims', label: 'Claims & MC' },
    { href: '/chat', label: 'Chat' },
  ] },
  { label: 'Purchasing', tabs: [
    { href: '/suppliers', label: 'Suppliers' },
    { href: '/stock', label: 'Stock' },
    { href: '/count', label: 'Stock count' },
    { href: '/scan', label: 'Scan' },
    { href: '/docs', label: 'Doc Center' },
  ] },
  { label: 'AI', tabs: [
    { href: '/csuite', label: 'AI C Suite' },
    { href: '/employees', label: 'AI Employees' },
    { href: '/content', label: 'Content' },
    { href: '/vault', label: 'Vault' },
  ] },
  { label: 'Account', tabs: [
    { href: '/admin', label: 'Settings' },
    { href: '/account', label: 'My account' },
  ] },
]

// Pages that light up "Reports" in the menus.
export const REPORT_PATHS = ['/reports', '/overview', '/report', '/flr', '/cogs', '/mgmt', '/subscriptions']

// The owners' (+) sheet, the same three rows as Escor Lite.
export const OWNER_QUICK: QuickAction[] = [
  { href: '/scan', icon: ScanLine, title: 'Scan a document', sub: 'Bill, invoice or receipt: photo or PDF' },
  { href: '/report', icon: Banknote, title: 'Log daily sales', sub: 'Daily report: sales, cash, notes' },
  { href: '/me/claim', icon: ReceiptText, title: 'New claim', sub: 'Amount and note' },
]
