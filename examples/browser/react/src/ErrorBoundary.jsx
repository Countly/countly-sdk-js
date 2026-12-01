import { Component } from 'react';
import { useCountly } from './CountlyProvider.jsx';

/**
 * Inner class boundary. We bridge to the Countly client via a wrapper that
 * pulls the client from context and passes it down — class components cannot
 * use hooks directly.
 */
class ErrorBoundaryInner extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    // Send the error to the Countly crashes plugin with the React component
    // stack as additional segmentation.
    this.props.client?.crashes?.report(error, { componentStack: info?.componentStack });
  }
  render() {
    if (this.state.error) {
      return (
        <div className="error-box">
          <h2>Something went wrong.</h2>
          <pre>{String(this.state.error?.message ?? this.state.error)}</pre>
          <button onClick={() => this.setState({ error: null })}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function ErrorBoundary({ children }) {
  const client = useCountly();
  return <ErrorBoundaryInner client={client}>{children}</ErrorBoundaryInner>;
}
