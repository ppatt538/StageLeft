import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import rehypeSanitize from 'rehype-sanitize';
import rehypeRaw from 'rehype-raw';
import { cn } from '@/lib/utils';
import { safeImageUrl, safeLinkUrl } from '../lib/markdown-safety';
import { markdownSanitizeSchema } from '../lib/markdown-sanitize-schema';

interface MarkdownContentProps {
  children: string;
  className?: string;
  compact?: boolean;
}

/**
 * Safe Markdown: raw HTML is parsed then sanitized, links limited to
 * https/http/mailto, images limited to HTTPS or the server's upload route. Link clicks never
 * bubble to the surrounding card.
 */
export function MarkdownContent({ children, className, compact = false }: MarkdownContentProps) {
  if (!children || !children.trim()) return null;
  return (
    <div
      className={cn(
        'prose prose-sm max-w-none break-words text-foreground/90',
        'prose-headings:font-semibold prose-headings:tracking-tight prose-headings:text-foreground',
        'prose-strong:text-foreground prose-li:my-0.5',
        'prose-a:text-primary prose-a:underline prose-a:underline-offset-2',
        'prose-pre:overflow-x-auto prose-pre:rounded-lg prose-pre:bg-muted prose-pre:text-foreground',
        'prose-code:rounded prose-code:bg-muted/80 prose-code:px-1 prose-code:py-0.5 prose-code:before:content-none prose-code:after:content-none',
        'prose-table:block prose-table:max-w-full prose-table:overflow-x-auto prose-th:text-foreground',
        'prose-img:my-3 prose-img:max-h-[420px] prose-img:rounded-lg prose-img:object-contain',
        compact && 'line-clamp-4 prose-p:my-1 prose-ul:my-1 prose-ol:my-1 prose-headings:my-1 prose-headings:text-sm prose-table:hidden prose-img:max-h-24',
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        rehypePlugins={[rehypeRaw, [rehypeSanitize, markdownSanitizeSchema]]}
        urlTransform={(url, key) => {
          if (key === 'src') return safeImageUrl(url) ?? '';
          if (key === 'href') return safeLinkUrl(url) ?? '';
          return defaultUrlTransform(url);
        }}
        components={{
          a: ({ node: _node, children: linkChildren, href, ...props }) => {
            if (!href) return <span>{linkChildren}</span>;
            return (
              <a
                {...props}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
              >
                {linkChildren}
              </a>
            );
          },
          img: ({ node: _node, alt, src }) => {
            const safe = typeof src === 'string' ? safeImageUrl(src) : undefined;
            if (!safe) return alt ? <span className="text-muted-foreground">[{alt}]</span> : null;
            return <img src={safe} alt={alt ?? ''} loading="lazy" referrerPolicy="no-referrer" />;
          },
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
