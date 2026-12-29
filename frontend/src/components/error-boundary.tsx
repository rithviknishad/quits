import { Component, type ReactNode } from "react";

/** A mistake in one screen shouldn't leave a white page. What was saved is safe on the server or in the queue. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main role="alert" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-5">
        <h1 className="text-2xl font-semibold">Something broke on this screen</h1>
        <p className="text-soft-foreground">Your expenses are safe. Open it again, and if it keeps happening, tell whoever runs Quits what you tapped.</p>
        <button type="button" className="big fill" onClick={() => location.assign("/")}>Open Quits again</button>
      </main>
    );
  }
}
