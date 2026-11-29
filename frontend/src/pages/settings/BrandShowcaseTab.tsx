import React from 'react';
import {
  ArrowDownLeft,
  ArrowRightLeft,
  ArrowUpRight,
  Bell,
  Bot,
  Calendar,
  Check,
  CreditCard,
  Droplet,
  Edit3,
  FileText,
  Flame,
  Home,
  Landmark,
  LayoutDashboard,
  List,
  Mail,
  Mic,
  PieChart,
  PiggyBank,
  Plug,
  Plus,
  Receipt,
  Repeat,
  ScanLine,
  Search,
  Settings,
  Shield,
  Smartphone,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Tv,
  User,
  Wallet,
  Wifi,
  Zap,
} from 'lucide-react';
import { FinSightLogoMark, OrbBadge } from '../../components/ui/Primitives';

const ICON_GROUPS: { title: string; items: { name: string; icon: React.ElementType }[] }[] = [
  {
    title: 'Money Management',
    items: [
      { name: 'bank', icon: Landmark },
      { name: 'wallet', icon: Wallet },
      { name: 'card', icon: CreditCard },
      { name: 'income', icon: ArrowDownLeft },
      { name: 'expense', icon: ArrowUpRight },
      { name: 'transfer', icon: ArrowRightLeft },
      { name: 'piggy', icon: PiggyBank },
      { name: 'target', icon: Target },
      { name: 'trend', icon: TrendingUp },
    ],
  },
  {
    title: 'Bills & Household',
    items: [
      { name: 'home', icon: Home },
      { name: 'zap', icon: Zap },
      { name: 'droplet', icon: Droplet },
      { name: 'phone', icon: Smartphone },
      { name: 'wifi', icon: Wifi },
      { name: 'tv', icon: Tv },
      { name: 'flame', icon: Flame },
      { name: 'receipt', icon: Receipt },
      { name: 'repeat', icon: Repeat },
      { name: 'shield', icon: Shield },
    ],
  },
  {
    title: 'Documents & Intelligence',
    items: [
      { name: 'file', icon: FileText },
      { name: 'scan', icon: ScanLine },
      { name: 'mail', icon: Mail },
      { name: 'bell', icon: Bell },
      { name: 'plug', icon: Plug },
      { name: 'mic', icon: Mic },
      { name: 'spark', icon: Sparkles },
      { name: 'chat', icon: Bot },
      { name: 'pie', icon: PieChart },
    ],
  },
  {
    title: 'Interface Controls',
    items: [
      { name: 'dashboard', icon: LayoutDashboard },
      { name: 'calendar', icon: Calendar },
      { name: 'list', icon: List },
      { name: 'plus', icon: Plus },
      { name: 'edit', icon: Edit3 },
      { name: 'trash', icon: Trash2 },
      { name: 'check', icon: Check },
      { name: 'search', icon: Search },
      { name: 'settings', icon: Settings },
      { name: 'user', icon: User },
    ],
  },
];

const INDIAN_BANKS = [
  'State Bank of India',
  'HDFC Bank',
  'ICICI Bank',
  'Axis Bank',
  'Kotak Mahindra Bank',
  'Punjab National Bank',
  'Bank of Baroda',
  'Canara Bank',
  'Union Bank of India',
  'IDFC FIRST Bank',
];

export const BrandShowcaseTab: React.FC = () => {
  return (
    <div className="space-y-5">
      <div className="px-4 py-2.5 rounded-xl bg-white/[0.03] border border-dashed border-white/[0.14] text-xs text-[#A0AAA4]">
        One logo and one vector icon grammar across every page. Official bank trademarks are not bundled — banks use clean initial badges or sanitized catalog assets.
      </div>

      {/* Logo System */}
      <div className="fs-panel p-5 space-y-3">
        <h3 className="text-sm font-medium text-[#F5F7F5]">Logo System</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-[14px] border border-white/[0.08] bg-[#0D1210] p-4 flex flex-col items-center justify-center gap-2.5 text-center min-h-[112px]">
            <FinSightLogoMark size={52} />
            <span className="text-xs text-[#68736C]">Icon Only</span>
          </div>
          <div className="rounded-[14px] border border-white/[0.08] bg-[#0D1210] p-4 flex flex-col items-center justify-center gap-2.5 text-center min-h-[112px]">
            <span className="flex items-center gap-2.5 text-base font-semibold tracking-[-0.02em] text-[#F5F7F5]">
              <FinSightLogoMark size={28} />
              <span>
                FinSight{' '}
                <b className="font-semibold bg-gradient-to-br from-[#d4fa45] to-[#22c55e] bg-clip-text text-transparent">
                  AI
                </b>
              </span>
            </span>
            <span className="text-xs text-[#68736C]">Dark Surface Header</span>
          </div>
          <div className="rounded-[14px] border border-[#dfe6df] bg-[#f4f7f4] p-4 flex flex-col items-center justify-center gap-2.5 text-center min-h-[112px]">
            <span className="flex items-center gap-2.5 text-base font-semibold tracking-[-0.02em] text-[#0a1a10]">
              <FinSightLogoMark size={28} />
              <span>
                FinSight{' '}
                <b className="font-semibold bg-gradient-to-br from-[#4c9a00] to-[#15803d] bg-clip-text text-transparent">
                  AI
                </b>
              </span>
            </span>
            <span className="text-xs text-[#46544a]">Light Background</span>
          </div>
          <div className="rounded-[14px] border border-white/[0.08] bg-[#0D1210] p-4 flex flex-col items-center justify-center gap-2.5 text-center min-h-[112px]">
            <span className="flex items-center gap-3">
              <FinSightLogoMark size={28} />
              <FinSightLogoMark size={20} />
            </span>
            <span className="text-xs text-[#68736C]">Compact &amp; Favicon</span>
          </div>
        </div>
      </div>

      {/* Icon Library */}
      <div className="fs-panel p-5 space-y-4">
        <h3 className="text-sm font-medium text-[#F5F7F5]">Icon Library</h3>
        {ICON_GROUPS.map((group) => (
          <div key={group.title} className="space-y-2">
            <h4 className="text-xs font-medium text-[#68736C]">{group.title}</h4>
            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-2.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.name}
                    className="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl border border-white/[0.08] bg-[#0D1210] text-[#68736C] hover:border-[#8BEE42]/30 hover:text-[#8BEE42] transition-all"
                  >
                    <Icon className="w-5 h-5 text-[#F5F7F5]" />
                    <span className="text-[11px]">{item.name}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* AI Identity & Bank Badges */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="fs-panel p-5 space-y-3">
          <h3 className="text-sm font-medium text-[#F5F7F5]">AI Identity Orbit</h3>
          <div className="flex items-center gap-5 py-2">
            <OrbBadge size={32} />
            <OrbBadge size={48} />
            <OrbBadge size={72} />
          </div>
          <p className="text-xs text-[#A0AAA4] leading-relaxed">
            Signature lime-emerald orbiting ring marking AI Expense Intelligence, onboarding initialization, and Kiyora AI.
          </p>
        </div>

        <div className="fs-panel p-5 space-y-3">
          <h3 className="text-sm font-medium text-[#F5F7F5]">Indian Bank Badges</h3>
          <div className="flex flex-wrap gap-2">
            {INDIAN_BANKS.map((bank) => (
              <span
                key={bank}
                className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.06] text-xs text-[#A0AAA4]"
              >
                <span className="w-5 h-5 rounded-md bg-[#A78BFA]/20 text-[#A78BFA] font-semibold grid place-items-center text-[11px]">
                  {bank[0]}
                </span>
                <span>{bank}</span>
              </span>
            ))}
          </div>
          <p className="text-xs text-[#68736C]">
            Displaying a bank badge identifies the institution name cleanly without implying a live gateway connection.
          </p>
        </div>
      </div>
    </div>
  );
};
