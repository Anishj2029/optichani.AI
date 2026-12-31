import { Component } from "react";

// React unmounts the whole page when a component throws while rendering.
// This shows a message instead, so one bad event cannot blank the dashboard.
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;

    return (
      <div role="alert" className="min-h-screen flex flex-col items-center justify-center gap-4 text-white">
        <h1 className="text-xl font-bold">Something went wrong on this page</h1>
        <p className="text-sm text-gray-400">Reload to start again. You will stay signed in.</p>
        <button
          onClick={() => window.location.reload()}
          className="bg-blue-600 hover:bg-blue-500 px-4 py-2 rounded-lg text-sm font-medium transition-colors"
        >
          Reload
        </button>
      </div>
    );
  }
}
