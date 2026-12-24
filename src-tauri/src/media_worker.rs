// One owner for Windows media sessions across all windows and MCP callers.
// A stalled provider can occupy this thread, but cannot grow a pool of workers.
use std::{
    sync::mpsc::{self, Receiver, SyncSender},
    time::{Duration, Instant},
};

const TIMEOUT: Duration = Duration::from_secs(4);
const COOLDOWN: Duration = Duration::from_secs(30);
const READ_TTL: Duration = Duration::from_millis(1500);

struct Request<T> {
    action: String,
    position: Option<i64>,
    deadline: Instant,
    reply: mpsc::Sender<Result<T, String>>,
}

pub(super) struct Reply<T>(Receiver<Result<T, String>>, Instant);

impl<T> Reply<T> {
    pub(super) fn wait(self) -> Result<T, String> {
        self.0
            .recv_timeout(self.1.saturating_duration_since(Instant::now()))
            .map_err(|_| "媒体会话超时或已断开".to_string())?
    }
}

pub(super) struct Worker<T>(SyncSender<Request<T>>);

impl<T: Clone + Send + 'static> Worker<T> {
    pub(super) fn start<C: 'static>(
        connect: impl Fn() -> Result<C, String> + Send + 'static,
        execute: impl Fn(&C, &str, Option<i64>) -> Result<T, String> + Send + 'static,
    ) -> Result<Self, String> {
        let (tx, rx) = mpsc::sync_channel::<Request<T>>(1);
        std::thread::Builder::new()
            .name("aura-media".into())
            .spawn(move || {
                let mut client = None;
                let mut cache: Option<(Instant, T)> = None;
                let mut retry_at = Instant::now();
                loop {
                    let req = match rx.recv_timeout(Duration::from_secs(30)) {
                        Ok(req) => req,
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                        Err(mpsc::RecvTimeoutError::Timeout) => {
                            // Release subscriptions when all cards are covered or removed.
                            client = None;
                            cache = None;
                            continue;
                        }
                    };
                    let now = Instant::now();
                    if now >= req.deadline {
                        continue;
                    }
                    if now < retry_at {
                        let _ = req.reply.send(Err("媒体服务暂时不可用".into()));
                        continue;
                    }
                    if req.action == "read" {
                        if let Some((at, value)) = &cache {
                            if at.elapsed() < READ_TTL {
                                let _ = req.reply.send(Ok(value.clone()));
                                continue;
                            }
                        }
                    }
                    cache = None;
                    let result = (|| {
                        if client.is_none() {
                            client = Some(connect()?);
                        }
                        if Instant::now() >= req.deadline {
                            return Err("媒体会话连接超时".to_string());
                        }
                        execute(client.as_ref().unwrap(), &req.action, req.position)
                    })();
                    let finished = Instant::now();
                    if finished >= req.deadline
                        || (result.is_err() && (req.action == "read" || client.is_none()))
                    {
                        client = None;
                        retry_at = Instant::now() + COOLDOWN;
                    } else if req.action == "read" {
                        if let Ok(value) = &result {
                            cache = Some((finished, value.clone()));
                        }
                    }
                    let _ = req.reply.send(result);
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(Self(tx))
    }

    pub(super) fn submit(&self, action: &str, position: Option<i64>) -> Result<Reply<T>, String> {
        let (reply, rx) = mpsc::channel();
        let deadline = Instant::now() + TIMEOUT;
        self.0
            .try_send(Request {
                action: action.into(),
                position,
                deadline,
                reply,
            })
            .map_err(|_| "媒体会话繁忙".to_string())?;
        Ok(Reply(rx, deadline))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicUsize, Ordering::SeqCst},
        Arc,
    };

    #[test]
    fn reuse_and_invalidate_after_control() {
        let connects = Arc::new(AtomicUsize::new(0));
        let count = connects.clone();
        let worker = Worker::start(
            move || {
                count.fetch_add(1, SeqCst);
                Ok(std::cell::Cell::new(0))
            },
            |client, _, _| {
                client.set(client.get() + 1);
                Ok(client.get())
            },
        )
        .unwrap();
        let call = |a| worker.submit(a, None).unwrap().wait().unwrap();
        assert_eq!(call("read"), 1);
        assert_eq!(call("read"), 1);
        assert_eq!(call("toggle"), 2);
        assert_eq!(call("read"), 3);
        assert_eq!(connects.load(SeqCst), 1);
    }

    #[test]
    fn failed_read_stops_reconnect_loop() {
        let connects = Arc::new(AtomicUsize::new(0));
        let count = connects.clone();
        let worker = Worker::<()>::start(
            move || Ok(count.fetch_add(1, SeqCst)),
            |_, _, _| Err("offline".into()),
        )
        .unwrap();
        for _ in 0..100 {
            assert!(worker.submit("read", None).unwrap().wait().is_err());
        }
        assert_eq!(connects.load(SeqCst), 1);
    }

    #[test]
    fn blocked_call_bounds_queue_and_discards_expired_control() {
        let (started, ready) = mpsc::channel();
        let (release, blocked) = mpsc::channel();
        let calls = Arc::new(AtomicUsize::new(0));
        let count = calls.clone();
        let worker = Worker::start(
            || Ok(()),
            move |_, _, _| {
                count.fetch_add(1, SeqCst);
                started.send(()).unwrap();
                blocked.recv().unwrap();
                Ok(())
            },
        )
        .unwrap();
        let first = worker.submit("read", None).unwrap();
        ready.recv_timeout(TIMEOUT).unwrap();
        let queued = worker.submit("next", None).unwrap();
        for _ in 0..10000 {
            assert!(worker.submit("read", None).is_err());
        }
        assert!(first.wait().is_err());
        std::thread::sleep(queued.1.saturating_duration_since(Instant::now()));
        release.send(()).unwrap();
        // Wait for the worker to drop the queued reply before checking the count.
        assert!(matches!(
            queued.0.recv_timeout(TIMEOUT),
            Err(mpsc::RecvTimeoutError::Disconnected)
        ));
        assert_eq!(calls.load(SeqCst), 1);
    }
}
