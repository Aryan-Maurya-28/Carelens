import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { wireDialogLightDismiss } from '../utils/accessibility';

interface ClinicalDialogProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const ClinicalDialog: React.FC<ClinicalDialogProps> = ({
  open,
  title,
  subtitle,
  onClose,
  children,
}) => {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    const cleanupDismiss = wireDialogLightDismiss(dialog);
    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    return () => {
      cleanupDismiss();
      dialog.removeEventListener('close', handleClose);
    };
  }, [onClose]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="clinical-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as React.DialogHTMLAttributes<HTMLDialogElement>)}
    >
      <div
        className="flex items-start justify-between gap-3 border-b px-4 py-3 sm:px-6 sm:py-4 sticky top-0 z-10"
        style={{ backgroundColor: 'var(--soft-bg)', borderColor: 'var(--soft-divider)' }}
      >
        <div className="min-w-0">
          <h1 id={titleId} className="text-base sm:text-lg font-semibold text-[#1F2937] break-words">
            {title}
          </h1>
          {subtitle && <p className="text-xs muted mt-0.5 break-words">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={() => ref.current?.close()}
          aria-label="Close dialog"
          className="button-icon shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-4 sm:p-6">{children}</div>
    </dialog>
  );
};
