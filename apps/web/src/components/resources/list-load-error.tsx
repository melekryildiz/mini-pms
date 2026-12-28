export function ListLoadError({
  message,
  retry,
}: {
  message: string;
  retry: () => Promise<void>;
}) {
  return (
    <div className="empty-state">
      <p role="alert" className="form-alert">
        {message}
      </p>
      <button
        type="button"
        className="table-button"
        onClick={() => void retry()}
      >
        Tekrar dene
      </button>
    </div>
  );
}
