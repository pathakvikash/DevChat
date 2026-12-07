/** Copy to the clipboard and say whether it worked; the "Copied" state clears itself after `ms`. Shared by every copy button (see useCopied). */
export function createCopier(opts: {
  write?: (text: string) => Promise<void>;
  onChange: (copied: boolean) => void;
  onError: () => void;
  ms?: number;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => clearTimeout(timer);
  return {
    stop,
    async copy(text: string): Promise<boolean> {
      try {
        await (opts.write ?? ((t) => navigator.clipboard.writeText(t)))(text);
      } catch {
        stop();
        opts.onChange(false);
        opts.onError();
        return false;
      }
      stop();
      opts.onChange(true);
      timer = setTimeout(() => opts.onChange(false), opts.ms ?? 1500);
      return true;
    },
  };
}
