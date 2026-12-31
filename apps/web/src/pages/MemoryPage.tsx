import type { MemoryKind, MemoryNodeDTO } from '@vyntheryx/shared';
import { Database, Plus, Search, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';

export function MemoryPage({ workspaceId }: { workspaceId: string }) {
  const [items, setItems] = useState<Array<MemoryNodeDTO & { persisted?: boolean }>>([]);
  const [vaultNote, setVaultNote] = useState('');
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [kind, setKind] = useState<MemoryKind>('insight');
  const [tagsText, setTagsText] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async (q?: string) => {
    setLoading(true);
    try {
      const res = await api.listMemory(workspaceId, q);
      setItems(res.items);
      setVaultNote(
        res.note
          ? `${res.persistedCount ?? 0} persisted repo node(s) + ${res.liveCount ?? 0} live node(s). ${res.note}`
          : '',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [workspaceId]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void load(query);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    await api.createMemory({
      workspaceId,
      kind,
      title: title.trim(),
      content: content.trim(),
      tags: tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      importance: 0.8,
      source: 'manual',
    });
    setTitle('');
    setContent('');
    setTagsText('');
    await load(query);
  };

  const handleDelete = async (id: string) => {
    await api.deleteMemory(id);
    await load(query);
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">
            Persistent Semantic Memory Vault
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Indexed workspace knowledge recalled automatically by the Cognitive Engine and specialist agents.
          </p>
          {vaultNote && <p className="text-[11px] text-slate-500 mt-1">{vaultNote}</p>}
        </div>

        <form onSubmit={handleSearch} className="flex gap-2 w-full sm:w-80">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Semantic search..."
              className="w-full rounded-xl bg-[#0C1018] border border-slate-800 pl-9 pr-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-500/60"
            />
          </div>
          <button
            type="submit"
            className="px-3 py-2 rounded-xl bg-slate-800 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
          >
            Search
          </button>
        </form>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleCreate}
          className="lg:col-span-4 rounded-2xl border border-slate-800 bg-[#0C1018] p-5 space-y-3 h-fit"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Plus className="w-4 h-4 text-cyan-400" />
            Store Memory Node
          </div>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as MemoryKind)}
            className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-slate-200"
          >
            <option value="insight">Insight</option>
            <option value="fact">Verified Fact</option>
            <option value="decision">Architecture Decision</option>
            <option value="procedure">Procedure</option>
            <option value="reference">Reference</option>
          </select>
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title"
            className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-slate-100"
          />
          <textarea
            required
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Knowledge content..."
            className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-slate-100"
          />
          <input
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="Tags (comma separated)"
            className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-slate-100"
          />
          <button
            type="submit"
            className="w-full rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:brightness-110 cursor-pointer"
          >
            Embed & Persist
          </button>
        </form>

        <div className="lg:col-span-8 space-y-3">
          {loading ? (
            <div className="text-xs text-slate-400 p-4">Searching memory...</div>
          ) : items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center space-y-2">
              <Database className="w-6 h-6 text-slate-500 mx-auto" />
              <div className="text-xs text-slate-400">
                No memory nodes stored in this workspace yet.
              </div>
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                      {item.kind}
                    </span>
                    <h3 className="text-sm font-semibold text-white">
                      {item.title}
                    </h3>
                    {item.persisted && (
                      <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
                        persisted · read-only
                      </span>
                    )}
                    {typeof item.similarity === 'number' && (
                      <span className="font-mono text-[10px] text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded">
                        sim {item.similarity.toFixed(2)}
                      </span>
                    )}
                  </div>
                  {!item.persisted && (
                    <button type="button"
                      onClick={() => void handleDelete(item.id)}
                      className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                      aria-label="Delete memory node"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <p className="text-xs text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {item.content}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1 text-[10px] font-mono text-slate-500">
                  <span>Source: {item.source}</span>
                  {item.embeddingModel && <span>· Vec: {item.embeddingModel}</span>}
                  {item.tags.map((t) => (
                    <span
                      key={t}
                      className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300"
                    >
                      #{t}
                    </span>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
