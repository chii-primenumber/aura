import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ShieldAlert } from 'lucide-react';
import { ScrollArea } from './ScrollArea';
import type { McpConfirmRequest } from '../types';
import { EASINGS, SPRINGS } from '../motion/tokens';

interface McpConfirmModalProps {
  request: McpConfirmRequest;
  onResolve: (id: string, approved: boolean) => void;
}

export const McpConfirmModal: React.FC<McpConfirmModalProps> = ({ request, onResolve }) => {
  const [remaining, setRemaining] = useState(() =>
    Math.max(0, request.expiresAt - Math.floor(Date.now() / 1000)),
  );

  useEffect(() => {
    const update = () => {
      setRemaining(Math.max(0, request.expiresAt - Math.floor(Date.now() / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [request.expiresAt]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onResolve(request.id, false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request.id, onResolve]);

  return (
    <motion.div
      data-overlay="McpConfirmModal"
      className="md3-scrim fixed inset-0 z-[120] grid place-items-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={() => onResolve(request.id, false)}
    >
      <motion.div
        role="alertdialog"
        aria-modal="true"
        aria-label="MCP 敏感操作确认"
        className="md3-dialog flex w-[min(420px,92vw)] flex-col gap-4 p-5"
        initial={{ opacity: 0, scale: 0.94, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 6, transition: { duration: 0.14, ease: EASINGS.exit } }}
        transition={SPRINGS.smooth}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="md3-icon-badge shrink-0" aria-hidden>
            <ShieldAlert size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-semibold leading-snug">{request.actionLabel}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px]">
              <span className="rounded-full bg-[var(--md-sys-color-primary-container)] px-2 py-0.5 font-medium text-[var(--md-sys-color-on-primary-container)]">
                {request.clientName}
              </span>
              <span className="font-mono text-[11px] opacity-70">{request.toolName}</span>
            </div>
          </div>
          <span className="rounded-full bg-[var(--md-sys-color-surface-container-highest)] px-2 py-0.5 text-[11px] font-medium tabular-nums opacity-80">
            {remaining}s
          </span>
        </div>

        <ScrollArea
          className="max-h-40 rounded-2xl bg-[var(--md-sys-color-surface-container-highest)]"
          viewportClassName="max-h-40"
          contentClassName="p-3 pr-5"
          trackInset={6}
        >
          <pre className="m-0 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words">
            {request.summary}
          </pre>
        </ScrollArea>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            className="md3-btn md3-btn-outlined px-4 py-2 text-[12.5px]"
            onClick={() => onResolve(request.id, false)}
          >
            拒绝
          </button>
          <button
            type="button"
            className="md3-btn md3-btn-filled px-5 py-2 text-[12.5px]"
            onClick={() => onResolve(request.id, true)}
          >
            允许本次
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
