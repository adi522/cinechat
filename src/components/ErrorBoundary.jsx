import { Component } from 'react';

/**
 * A page that throws should still be a page.
 *
 * Without this, one bad render unmounts the whole tree and the phone shows an
 * empty dark screen with nothing to read and nothing to tap - which is exactly
 * how a missing import looked in the movie route. Here the header stays, and
 * the person gets a sentence and a way back instead of a blank screen.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('page.crashed', error, info?.componentStack);
  }

  componentDidUpdate(prevProps) {
    // A new route is a fresh start; keep the boundary from staying latched.
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card-surface px-5 py-10 text-center text-sm text-slate-400">
        <p className="text-slate-200">This page hit a problem while drawing itself.</p>
        <p className="mt-2 text-xs text-slate-500">
          The rest of the site still works. Try again, or go back to the catalogue.
        </p>
        <div className="mt-4 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 transition hover:border-ember-400/40 hover:text-ember-300"
          >
            Try again
          </button>
          <a href="/" className="text-xs text-ember-400 hover:underline">
            Back to the catalogue
          </a>
        </div>
      </div>
    );
  }
}
