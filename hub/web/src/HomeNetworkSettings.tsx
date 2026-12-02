import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { useApi } from './useApi';

interface HomeNetworkState {
  /** The NAS's own subnets, found by the hub. */
  detected: string[];
  /** Networks the owner added. */
  extra: string[];
}

// The home network (0005): who may open the web interface, and where phones count as at home. The NAS's own subnets
// always count; the owner can add others, such as a second VLAN.
export function HomeNetworkSettings() {
  const { data, reload } = useApi<HomeNetworkState>('/api/home-network');
  const [text, setText] = useState('');
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => setText(data ? data.extra.join('\n') : ''), [data]);
  const save = () =>
    void api('PUT', '/api/home-network', { extra: text.split(/[\s,]+/).filter(Boolean) }).then(
      () => (setMessage({ text: 'Saved.', error: false }), reload()),
      (e: ApiError) => setMessage({ text: e.message, error: true }),
    );
  return (
    <div className="card card-body mb-3">
      <h2>Home network</h2>
      <p className="muted small">
        The web interface opens only from the home network, and the app counts as at home there. That is the NAS's own networks
        {data ? (
          <>
            {' '}
            (<strong>{data.detected.join(', ') || 'none found'}</strong>)
          </>
        ) : null}{' '}
        and any you add here, one per line, such as <code>192.168.20.0/24</code> for a second VLAN. Requests that come through a proxy never count as home.
      </p>
      <textarea className="form-control form-control-sm mb-2" rows={3} style={{ maxWidth: '24rem' }} value={text} onChange={(e) => setText(e.target.value)} placeholder="192.168.20.0/24" />
      <div className="line">
        <button className="btn btn-primary btn-sm" onClick={save}>
          Save
        </button>
        {message && <span className={message.error ? 'text-danger' : 'text-success'}>{message.text}</span>}
      </div>
    </div>
  );
}
