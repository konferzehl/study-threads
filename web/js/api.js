// Calls to server.py.
const request = (path, method, body, signal) => fetch('/api/' + path, {method, body: JSON.stringify(body), signal});

export async function api(path, method = 'GET', body = undefined) {
  const res = await request(path, method, body);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

// Runs a prompt and yields the reply piece by piece.
export async function* streamReply(body, signal) {
  const res = await request('run', 'POST', body, signal);
  if (!res.ok) throw new Error((await res.json()).error);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let buffer = '';;) {
    const {done, value} = await reader.read();
    if (done) return;
    const lines = (buffer + value).split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const {error, text} = JSON.parse(line);
      if (error) throw new Error(error);
      if (text) yield text;
    }
  }
}
