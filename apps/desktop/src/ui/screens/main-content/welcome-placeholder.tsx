export function WelcomePlaceholder() {
  return (
    <div className="absolute inset-0 flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-3 bg-bg-base p-8 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-trove-blue/20 bg-trove-blue/10">
        <span className="text-xl font-semibold text-trove-blue">T</span>
      </div>
      <div>
        <p className="font-medium text-fg-primary">Welcome to Trove</p>
        <p className="mt-1 max-w-sm text-xs text-fg-tertiary">
          Click a file in the Explorer to open it here, or start a conversation in the sidebar.
        </p>
      </div>
    </div>
  );
}
