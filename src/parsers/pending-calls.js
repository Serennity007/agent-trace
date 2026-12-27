'use strict';

// One index per event stream. An anonymous result may resolve a single
// outstanding call, but an unknown explicit ID must never steal another call.
class PendingCalls {
  constructor() {
    this.calls = new Map();
  }

  add(id, call) {
    this.calls.set(id ?? Symbol(), call);
  }

  finish(id, timestamp, error = null) {
    const key = id ?? (this.calls.size === 1 ? this.calls.keys().next().value : null);
    const call = this.calls.get(key);
    if (!call) return null;
    this.calls.delete(key);
    call.success = error === null;
    call.error = error;
    if (call.timestamp && timestamp && timestamp >= call.timestamp) {
      call.duration = (timestamp - call.timestamp) / 1000;
    }
    return call;
  }
}

module.exports = { PendingCalls };
