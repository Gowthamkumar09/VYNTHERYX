import { AlertTriangle, KeyRound, ArrowRight } from 'lucide-react';

export function ProviderSetupBanner({
  onOpenProviders,
  message,
}: {
  onOpenProviders: () => void;
  message?: string;
}) {
  return (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg bg-amber-500/15 text-amber-300 shrink-0">
          <AlertTriangle className="w-4 h-4" />
        </div>
        <div>
          <h4 className="text-sm font-semibold text-amber-100">
            AI Model Provider Required
          </h4>
          <p className="text-xs text-amber-200/80 mt-0.5 leading-relaxed">
            {message ||
              'VYNTHERYX never fakes AI outputs. Connect a live provider (Google Gemini, OpenAI-compatible, Anthropic, or local Ollama) in the Provider Vault to execute real reasoning and multi-agent runs.'}
          </p>
        </div>
      </div>
      <button type="button"
        onClick={onOpenProviders}
        className="inline-flex items-center gap-1.5 shrink-0 px-3.5 py-2 rounded-lg bg-amber-400 text-slate-950 font-semibold text-xs hover:bg-amber-300 transition cursor-pointer"
      >
        <KeyRound className="w-3.5 h-3.5" />
        Configure Provider
        <ArrowRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
