// The home hero suspends for a moment while it renders. Without this, the root loading.tsx would flash the
// signed-in app skeleton (sidebar and cards) on the public page; an empty fallback shows nothing instead.
export default function WelcomeLoading() {
  return null;
}
