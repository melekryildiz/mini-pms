'use client';

import { Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import styles from './resource-feedback.module.css';

export function SuccessNotice({ message }: { message: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const checkRef = useRef<HTMLDivElement>(null);
  const messageRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    messageRef.current?.focus({ preventScroll: true });

    const animation = window.matchMedia?.('(prefers-reduced-motion: reduce)')
      ?.matches
      ? undefined
      : checkRef.current?.animate?.(
          [
            { opacity: 0, transform: 'scale(0.55)' },
            { opacity: 1, transform: 'scale(1.12)', offset: 0.7 },
            { opacity: 1, transform: 'scale(1)' },
          ],
          { duration: 360, easing: 'ease-out' },
        );
    return () => {
      animation?.cancel();
      dialog?.close();
    };
  }, []);

  return (
    <dialog
      aria-labelledby={titleId}
      className={styles['modal-overlay']}
      ref={dialogRef}
      style={{ borderWidth: 0 }}
    >
      <div className={styles['modal-card']}>
        <div
          aria-hidden="true"
          className={`${styles['modal-icon']} ${styles['success-icon']}`}
          ref={checkRef}
        >
          ✓
        </div>
        <h3
          className={styles['modal-title']}
          id={titleId}
          ref={messageRef}
          role="status"
          tabIndex={-1}
          style={{ fontSize: 16, fontWeight: 400, outline: 'none' }}
        >
          {message}
        </h3>
        <button
          className={`secondary-action ${styles['modal-button']}`}
          onClick={() => dialogRef.current?.close()}
          type="button"
        >
          Tamam
        </button>
      </div>
    </dialog>
  );
}

export function DeleteConfirmation({
  description,
  onCancel,
  onConfirm,
}: {
  description: string;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    titleRef.current?.focus({ preventScroll: true });
    return () => dialog?.close();
  }, []);

  async function confirm() {
    if (deleting) return;
    setDeleting(true);
    setError('');
    try {
      await onConfirm();
      onCancel();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Silme işlemi başarısız.',
      );
      setDeleting(false);
    }
  }

  return (
    <dialog
      aria-describedby={descriptionId}
      aria-labelledby={titleId}
      className={styles['modal-overlay']}
      onCancel={(event) => {
        event.preventDefault();
        if (!deleting) onCancel();
      }}
      ref={dialogRef}
      style={{ borderWidth: 0 }}
    >
      <div className={styles['modal-card']}>
        <div
          aria-hidden="true"
          className={`${styles['modal-icon']} ${styles['delete-icon']}`}
        >
          <Trash2 size={28} />
        </div>
        <h2
          className={styles['modal-title']}
          id={titleId}
          ref={titleRef}
          tabIndex={-1}
          style={{ fontSize: 16, fontWeight: 500 }}
        >
          Silmek istediğinize emin misiniz?
        </h2>
        <p className={styles['modal-description']} id={descriptionId}>
          {description}
        </p>
        {error && (
          <p className="form-alert" role="alert">
            {error}
          </p>
        )}
        <div className={styles['modal-actions']}>
          <button
            className={`secondary-action ${styles['modal-button']}`}
            disabled={deleting}
            onClick={onCancel}
            type="button"
          >
            Vazgeç
          </button>
          <button
            className={`secondary-action ${styles['modal-button']} ${styles['delete-button']}`}
            disabled={deleting}
            onClick={() => void confirm()}
            type="button"
          >
            {deleting ? 'Siliniyor…' : 'Sil'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
