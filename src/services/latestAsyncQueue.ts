export type LatestAsyncTask = (isCurrent: () => boolean) => void | Promise<void>;

export const createLatestAsyncQueue = () => {
  let latestRequest = 0;
  let queue = Promise.resolve();

  return (task: LatestAsyncTask): Promise<void> => {
    const request = ++latestRequest;
    const isCurrent = () => request === latestRequest;
    const run = async () => {
      if (isCurrent()) await task(isCurrent);
    };
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
  };
};
