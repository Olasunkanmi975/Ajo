import { Status } from '../lib/stellar';

export function StatusBadge({ status }: { status: Status }) {
  if (status === Status.Open) {
    return <span className="badge badge-open">Open</span>;
  }
  if (status === Status.Active) {
    return <span className="badge badge-active">Active</span>;
  }
  return <span className="badge badge-completed">Completed</span>;
}
