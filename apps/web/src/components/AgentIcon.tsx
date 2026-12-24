import {
  Bot, BrainCircuit, Bug, Database, FileText, Gauge, GitBranch,
  Layers, Lightbulb, MonitorSmartphone, Package, Rocket, Search, Server,
  ShieldCheck, Sparkles, Target, TestTube2, Workflow,
} from 'lucide-react';

const roleIcons: [string, typeof Bot][] = [
  ['ai/ml', BrainCircuit], ['backend', Server], ['database', Database],
  ['debug', Bug], ['dependency', Package], ['deployment', Rocket],
  ['devops', Workflow], ['documentation', FileText], ['frontend', MonitorSmartphone],
  ['generative', Sparkles], ['github', GitBranch], ['idea', Lightbulb],
  ['performance', Gauge], ['product', Target], ['quality', ShieldCheck],
  ['release', Rocket], ['research', Search], ['security', ShieldCheck],
  ['architect', Layers], ['testing', TestTube2],
];

export function AgentIcon({ name }: { name: string }) {
  const n = name.toLowerCase();
  // Language agents get their language mark, drawn inline (no external CDN).
  if (n.includes('python')) return (
    <svg viewBox="0 0 24 24" className="w-5 h-5" aria-label="Python"><path fill="#3776ab" d="M12 2C9 2 7 3.5 7 6v4h6v1H6c-2 0-3 2-3 5s1 5 3 5h1v-4c0-3 2-4 5-4h3c2 0 3-1.5 3-4V6c0-2.5-2-4-6-4Z"/><path fill="#ffd343" d="M12 22c3 0 5-1.5 5-4v-4h-6v-1h7c2 0 3-2 3-5s-1-5-3-5h-1v4c0 3-2 4-5 4H9c-2 0-3 1.5-3 4v3c0 2.5 2 4 6 4Z"/><circle cx="9.5" cy="5" r="1" fill="#fff"/><circle cx="14.5" cy="19" r="1" fill="#fff"/></svg>
  );
  if (n.includes('javascript')) return <span className="flex w-5 h-5 items-end justify-end rounded-[3px] bg-[#f7df1e] pr-0.5 text-[8px] font-bold leading-none text-black" aria-label="JavaScript">JS</span>;
  if (n.includes('java')) return <span className="text-[15px] leading-none" aria-label="Java">☕</span>;
  if (n.includes('c++')) return <span className="flex w-5 h-5 items-center justify-center rounded-full bg-[#00599c] text-[8px] font-bold text-white" aria-label="C++">C++</span>;
  if (n === 'c engineer' || n.startsWith('c ')) return <span className="flex w-5 h-5 items-center justify-center rounded-full bg-[#283593] text-[11px] font-bold text-white" aria-label="C">C</span>;
  const Icon = roleIcons.find(([k]) => n.includes(k))?.[1] ?? Bot;
  return <Icon className="w-5 h-5" aria-label={name} />;
}
