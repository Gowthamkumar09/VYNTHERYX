import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export function MarkdownView({
  content,
  className = '',
}: {
  content: string;
  className?: string;
}) {
  return (
    <div
      className={`prose prose-invert prose-sm max-w-none
        prose-headings:font-display prose-headings:text-slate-100 prose-headings:tracking-tight
        prose-p:text-slate-200/90 prose-p:leading-relaxed
        prose-strong:text-white prose-code:text-cyan-300 prose-code:bg-slate-900/90 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded
        prose-pre:bg-[#06080D] prose-pre:border prose-pre:border-slate-800/80 prose-pre:rounded-xl
        prose-a:text-cyan-400 prose-li:text-slate-200/90
        prose-table:border-collapse prose-th:border prose-th:border-slate-700/70 prose-th:px-3 prose-th:py-1.5 prose-th:bg-slate-900/80
        prose-td:border prose-td:border-slate-800/70 prose-td:px-3 prose-td:py-1.5
        ${className}`}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}
