// src/components/shivir/PrintGuideTip.jsx
// Photoshop/InDesign-style hover tooltip with a crisp SVG visual diagram
// explaining Margin, Gap, and Bleed for print-shop ID card & sticker layouts.

import { HelpCircle } from 'lucide-react';

const GUIDES = {
  margin: {
    title: 'Sheet Margin (Safe Edge)',
    desc: 'Blank space between the paper edge and your first card/sticker. Keeps content inside the printer’s printable area (typically 5–10 mm).',
    svg: (
      <svg viewBox="0 0 120 72" className="w-full h-16 rounded border border-slate-700 bg-slate-800">
        {/* Paper */}
        <rect x="6" y="6" width="108" height="60" fill="#ffffff" rx="2" />
        {/* Margin zone highlight */}
        <rect x="6" y="6" width="108" height="60" fill="none" stroke="#38bdf8" strokeWidth="8" strokeOpacity="0.35" />
        {/* Cards inside */}
        <rect x="16" y="16" width="40" height="40" fill="#fed7aa" stroke="#ea580c" strokeWidth="1.2" rx="1" />
        <rect x="64" y="16" width="40" height="40" fill="#fed7aa" stroke="#ea580c" strokeWidth="1.2" rx="1" />
        {/* Margin arrow */}
        <line x1="6" y1="36" x2="16" y2="36" stroke="#0284c7" strokeWidth="1.5" />
        <text x="8" y="32" fontSize="6" fill="#0284c7" fontWeight="bold">M</text>
      </svg>
    ),
  },
  gap: {
    title: 'Card / Sticker Gap',
    desc: 'Space between neighbouring cards/stickers on the same sheet. Gives room for crop marks and clean cutting (0 mm if cards share a single cut, 3–5 mm if bleed is used).',
    svg: (
      <svg viewBox="0 0 120 72" className="w-full h-16 rounded border border-slate-700 bg-slate-800">
        <rect x="6" y="6" width="108" height="60" fill="#ffffff" rx="2" />
        <rect x="14" y="14" width="40" height="44" fill="#fed7aa" stroke="#ea580c" strokeWidth="1.2" rx="1" />
        <rect x="66" y="14" width="40" height="44" fill="#fed7aa" stroke="#ea580c" strokeWidth="1.2" rx="1" />
        {/* Gap highlight */}
        <rect x="54" y="14" width="12" height="44" fill="#38bdf8" fillOpacity="0.35" />
        <line x1="54" y1="36" x2="66" y2="36" stroke="#0284c7" strokeWidth="1.5" />
        <text x="55" y="32" fontSize="6" fill="#0284c7" fontWeight="bold">Gap</text>
      </svg>
    ),
  },
  bleed: {
    title: 'Bleed Margin (Print Over-Edge)',
    desc: 'Extra 2–3 mm of background artwork printed outside the cut line. Prevents thin white edges if the paper cutter shifts slightly.',
    svg: (
      <svg viewBox="0 0 120 72" className="w-full h-16 rounded border border-slate-700 bg-slate-800">
        <rect x="6" y="6" width="108" height="60" fill="#ffffff" rx="2" />
        {/* Bleed outer artwork */}
        <rect x="24" y="10" width="72" height="52" fill="#fdba74" fillOpacity="0.6" stroke="#f97316" strokeWidth="1" strokeDasharray="2 2" />
        {/* Final trim line */}
        <rect x="32" y="16" width="56" height="40" fill="#fff7ed" stroke="#0f172a" strokeWidth="1.2" />
        <text x="43" y="38" fontSize="7" fill="#0f172a" fontWeight="bold">TRIM LINE</text>
        <text x="25" y="15" fontSize="5.5" fill="#c2410c" fontWeight="bold">Bleed</text>
      </svg>
    ),
  },
};

export default function PrintGuideTip({ type }) {
  const g = GUIDES[type];
  if (!g) return null;

  return (
    <span className="group relative inline-flex items-center align-middle ml-1">
      <HelpCircle
        tabIndex={0}
        className="h-3 w-3 cursor-help text-slate-400 hover:text-orange-600 focus:text-orange-600 focus:outline-none"
      />
      <div className="pointer-events-none invisible absolute bottom-full left-1/2 z-50 mb-2 w-56 -translate-x-1/2 rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-left text-white opacity-0 shadow-xl transition-all duration-150 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
        {g.svg}
        <p className="mt-2 text-[11px] font-bold text-orange-400">{g.title}</p>
        <p className="mt-0.5 text-[10px] leading-relaxed text-slate-300">{g.desc}</p>
      </div>
    </span>
  );
}
