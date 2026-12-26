// Loaded as text into a disposable worker on an opaque origin.
self.onmessage = async ({data: {assets, code, filename, helpers}, ports}) => {
  self.onmessage = null;
  const send = ports[0].postMessage.bind(ports[0]);
  // Require evidence of CSP enforcement in this worker before accepting code.
  const blocked = new Promise(resolve => {
    self.addEventListener('securitypolicyviolation', event => {
      if (event.isTrusted && event.effectiveDirective === 'connect-src' &&
          event.disposition === 'enforce') resolve(true);
    });
    setTimeout(() => resolve(false), 2000);
  });
  const probe = URL.createObjectURL(new Blob(['local check']));
  const fetched = await fetch(probe).then(() => true, () => false);
  URL.revokeObjectURL(probe);
  if (self.origin !== 'null' || fetched || !(await blocked)) {
    send({state: 'Browser isolation unavailable'});
    return;
  }
  const moduleFrom = bytes => import(/* @vite-ignore */ URL.createObjectURL(
    new Blob([bytes], {type: 'text/javascript'})));
  let output = '';
  const write = text => {
    const remaining = 65536 - output.length;
    if (remaining > 0) output += text.slice(0, remaining);
  };
  let python;
  try {
    // Pyodide expects URLs. Supply bytes in memory, keeping connect-src closed.
    const base = 'https://runtime.invalid/';
    self.fetch = async url => {
      if (String(url) === base + 'pyodide.asm.wasm')
        return new Response(assets.wasm, {headers: {'Content-Type': 'application/wasm'}});
      if (String(url) === base + 'python_stdlib.zip') return new Response(assets.stdlib);
      throw new Error('Network disabled');
    };
    const { loadPyodide } = await moduleFrom(assets.loader);
    python = await loadPyodide({
      indexURL: base, packageBaseUrl: base,
      createPyodideModule: (await moduleFrom(assets.asm)).default,
      lockFileContents: new TextDecoder().decode(assets.lock),
      stdin: () => null,
    });
    const decoder = new TextDecoder();
    const stream = {
      write(bytes) {
        if (output.length < 65536) write(decoder.decode(bytes, {stream: true}));
        return bytes.length;
      },
    };
    python.setStdout(stream);
    python.setStderr(stream);
    python.runPython("import sys; sys.stdout.reconfigure(write_through=True); sys.stderr.reconfigure(write_through=True)");
  } catch (error) {
    send({state: 'Python unavailable', output: String(error)});
    return;
  }
  send({state: 'Running'});
  try {
    const root = '/workspace';
    const script = root + '/' + filename;
    python.FS.mkdir(root);
    python.FS.chdir(root);
    python.FS.writeFile(script, code);
    for (const {path, bytes} of helpers) {
      const target = root + '/' + path;
      python.FS.mkdirTree(target.slice(0, target.lastIndexOf('/')));
      python.FS.writeFile(target, bytes);
    }
    python.globals.set('__file__', script);
    python.runPython("sys.path.insert(0, '/workspace'); sys.argv = [__file__]");
    python.runPython(code, {filename: script});
    python.runPython("__import__('sys').stdout.flush(); __import__('sys').stderr.flush()");
    send({state: 'Finished', output});
  } catch (error) {
    write(String(error));
    // Keep the message, source lines and stdout out of the proposed chat draft.
    const type = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(error?.type || '') ? error.type : 'a Python error';
    const frame = [...String(error).matchAll(/File "(\/workspace\/[^"]+)", line (\d{1,6})/g)].at(-1);
    const line = frame?.[1] === '/workspace/' + filename ? frame[2] : null;
    send({state: 'Python error', output, summary: line ? `${type} on line ${line}` : type});
  }
};
