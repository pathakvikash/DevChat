export default function SettingsLoading() {
  return (
    <main className="max-w-4xl animate-pulse">
      <div className="mb-7 space-y-2">
        <div className="h-8 w-44 glass rounded" />
        <div className="h-4 w-80 max-w-full glass rounded" />
      </div>
      <div className="space-y-6">
        {[0, 1].map((item) => <div key={item} className="glass-card rounded-[var(--glass-radius-xl)] p-6 space-y-4">
          <div className="h-6 w-40 glass rounded" />
          <div className="h-9 glass rounded" />
          <div className="h-9 glass rounded" />
        </div>)}
      </div>
    </main>
  );
}
