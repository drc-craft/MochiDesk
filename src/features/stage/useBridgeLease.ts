import { useEffect, useState } from 'react';
import { CMD, invoke } from '../../services/commands';
import { EVT, listen } from '../../services/events';

export function useBridgeLease() {
  const [leased, setLeased] = useState(false);
  useEffect(() => {
    let alive = true, changed = false;
    const subscription = listen(EVT.bridge_lease, ({ payload }) => {
      changed = true;
      if (alive) setLeased(payload);
    });
    // Cover a window mounting or reloading during an existing lease.
    void subscription.then(() => invoke(CMD.bridge_leased)).then(value => {
      if (alive && !changed) setLeased(value);
    }).catch(console.error);
    return () => { alive = false; void subscription.then(off => off()); };
  }, []);
  return leased;
}
