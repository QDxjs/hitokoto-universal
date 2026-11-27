// Small CDP transport with bounded waits. Uses only Node's built-in WebSocket.
export function createCdpClient(socket, { timeoutMs = 10000 } = {}) {
  let commandId = 0;
  let closed = false;
  const pending = new Map();

  function rejectPending(error) {
    closed = true;
    for (const command of pending.values()) {
      clearTimeout(command.timer);
      command.reject(error);
    }
    pending.clear();
  }

  function onMessage(event) {
    let response;
    try { response = JSON.parse(event.data); }
    catch { rejectPending(new Error('Invalid JSON received from browser debug connection.')); return; }
    if (!response || typeof response !== 'object' || Array.isArray(response)) {
      rejectPending(new Error('Invalid CDP message received from browser debug connection.'));
      return;
    }
    const command = pending.get(response.id);
    if (!command) return; // CDP events and responses to timed-out commands.
    pending.delete(response.id);
    clearTimeout(command.timer);
    if (response.error) command.reject(new Error(response.error.message));
    else command.resolve(response.result);
  }
  const onClose = () => rejectPending(new Error('Browser debug connection closed.'));
  const onError = () => rejectPending(new Error('Browser debug connection failed.'));
  socket.addEventListener('message', onMessage);
  socket.addEventListener('close', onClose);
  socket.addEventListener('error', onError);

  function send(method, params = {}) {
    if (closed || socket.readyState !== 1) return Promise.reject(new Error('Browser debug connection is not open.'));
    return new Promise((resolve, reject) => {
      const id = ++commandId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Browser command timed out: ${method}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try { socket.send(JSON.stringify({ id, method, params })); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
  }

  function dispose() {
    rejectPending(new Error('Browser debug client disposed.'));
    socket.removeEventListener('message', onMessage);
    socket.removeEventListener('close', onClose);
    socket.removeEventListener('error', onError);
  }
  return { send, dispose };
}
