import {
  Archive, Banknote, BarChart3, Bot, Boxes, CalendarCheck, CalendarDays, CircleCheck, ClipboardList, Clock, Ellipsis,
  FileBarChart, FolderOpen, History, Home, Landmark, LayoutDashboard, LayoutGrid, Megaphone, MessageCircle, NotebookPen,
  Package, PieChart, Plus, Receipt, ReceiptText, Repeat, ScanLine, Settings, SquareCheck, TriangleAlert, Truck, User,
  UserRound, Users, type LucideIcon,
} from 'lucide-react'

// One line-icon set for the whole app (lucide, thin outline). No emoji in menus.
export const TAB_ICONS: Record<string, LucideIcon> = {
  '/': Home, '/reports': BarChart3, '/overview': LayoutDashboard, '/report': NotebookPen, '/flr': PieChart,
  '/cogs': Package, '/mgmt': FileBarChart, '/subscriptions': Repeat, '/approvals': CircleCheck, '/csuite': Landmark,
  '/content': Megaphone, '/tasks': SquareCheck, '/employees': Bot, '/vault': Archive, '/people': Users,
  '/team': CalendarDays, '/clock': Clock, '/team/history': History, '/hr': CalendarCheck, '/claims': Receipt,
  '/chat': MessageCircle, '/suppliers': Truck, '/stock': Boxes, '/count': ClipboardList, '/scan': ScanLine,
  '/docs': FolderOpen, '/admin': Settings, '/account': UserRound, '/me': User, '/hub': LayoutGrid,
}

export const MoreIcon = Ellipsis
export const PlusIcon = Plus
export { Banknote, ReceiptText, ScanLine, CalendarCheck, TriangleAlert }

export function TabIcon({ href, size = 20 }: { href: string; size?: number }) {
  const I = TAB_ICONS[href] ?? LayoutGrid
  return <I size={size} strokeWidth={1.6} aria-hidden="true" />
}
