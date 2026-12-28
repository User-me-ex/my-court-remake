const targetId = '8A1B8FC7CD3E05CF61DF5AFFE4666C00';
const wsUrl = `ws://127.0.0.1:9222/devtools/page/${targetId}`;

const ws = new WebSocket(wsUrl);
let id = 1;
const pending = new Map();

const send = (method, params = {}) => new Promise((resolve, reject) => {
  const requestId = id++;
  pending.set(requestId, { resolve, reject });
  ws.send(JSON.stringify({ id: requestId, method, params }));
});

const evaluate = async (expression) => {
  const response = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (response.result?.exceptionDetails) throw new Error(response.result.exceptionDetails.text);
  return response.result?.result?.value;
};

ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (!message.id) return;
  const handler = pending.get(message.id);
  if (!handler) return;
  pending.delete(message.id);
  if (message.error) handler.reject(new Error(message.error.message));
  else handler.resolve(message);
};

ws.onopen = async () => {
  try {
    await send('Runtime.enable');
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const snapshot = await evaluate(`(() => ({
      title: document.title,
      url: location.href,
      text: (document.body?.innerText || '').slice(0, 5000),
      buttons: [...document.querySelectorAll('button')].map((element, index) => ({
        index,
        text: (element.innerText || element.getAttribute('aria-label') || '').trim(),
      })).filter((item) => item.text),
      inputs: [...document.querySelectorAll('input, textarea')].map((element, index) => ({
        index,
        type: element.type,
        placeholder: element.placeholder,
        aria: element.getAttribute('aria-label'),
      })),
      links: [...document.querySelectorAll('a')].map((element) => ({
        text: element.innerText.trim(),
        href: element.href,
      })).filter((item) => item.text && item.href),
    }))()`);

    console.log(JSON.stringify(snapshot, null, 2));
  } catch (error) {
    console.error(error.stack || error.message);
  } finally {
    ws.close();
  }
};
