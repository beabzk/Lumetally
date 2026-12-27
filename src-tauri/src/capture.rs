use serde::Serialize;

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CaptureStatus {
    #[default]
    Stopped,
    Starting,
    Running,
    Stopping,
    Error,
}

#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureView {
    pub connected: bool,
    pub capture_status: CaptureStatus,
    pub capture_revision: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CaptureAction {
    Start,
    Stop,
}

#[derive(Debug, Eq, PartialEq)]
pub enum Transition {
    Started,
    Stopped,
    Interrupted,
    Failed {
        action: CaptureAction,
        error: String,
    },
}

#[derive(Clone, Copy)]
pub enum Observation {
    Ready,
    Waiting,
    Unavailable,
}

#[derive(Default)]
pub struct CaptureLifecycle {
    view: CaptureView,
    epoch: u64,
    operation: Option<Operation>,
    closing: bool,
}

#[derive(Clone, Copy)]
struct Operation {
    action: CaptureAction,
    accepted_at: Option<u64>,
}

impl CaptureLifecycle {
    pub fn snapshot(&self) -> CaptureView {
        self.view.clone()
    }
    pub fn epoch(&self) -> u64 {
        self.epoch
    }

    pub fn begin(&mut self, action: CaptureAction) -> Option<u64> {
        if self.closing
            || self.operation.is_some()
            || (action == CaptureAction::Start && self.view.connected)
            || (action == CaptureAction::Stop && !self.view.connected)
        {
            return None;
        }
        self.epoch += 1;
        self.operation = Some(Operation {
            action,
            accepted_at: None,
        });
        self.set_status(
            if action == CaptureAction::Start {
                CaptureStatus::Starting
            } else {
                CaptureStatus::Stopping
            },
            self.view.connected,
        );
        Some(self.epoch)
    }

    pub fn complete(
        &mut self,
        ticket: u64,
        result: Result<(), String>,
        now: u64,
    ) -> Option<Transition> {
        if ticket != self.epoch || self.closing {
            return None;
        }
        let operation = self.operation.as_mut()?;
        match result {
            Ok(()) => {
                operation.accepted_at.get_or_insert(now);
                None
            }
            Err(error) => {
                let action = operation.action;
                self.operation = None;
                self.epoch += 1;
                self.set_status(
                    if self.view.connected {
                        CaptureStatus::Running
                    } else {
                        CaptureStatus::Error
                    },
                    self.view.connected,
                );
                Some(Transition::Failed { action, error })
            }
        }
    }

    pub fn observe(
        &mut self,
        epoch: u64,
        observation: Observation,
        now: u64,
    ) -> Option<Transition> {
        if epoch != self.epoch || self.closing {
            return None;
        }
        if let Some(operation) = self.operation {
            match operation.action {
                CaptureAction::Start => {
                    if matches!(observation, Observation::Ready) {
                        self.operation = None;
                        self.set_status(CaptureStatus::Running, true);
                        return Some(Transition::Started);
                    }
                    // The administrator prompt can remain open indefinitely. Only
                    // start the readiness clock once Windows accepts the launch.
                    if operation
                        .accepted_at
                        .is_some_and(|start| now.saturating_sub(start) >= 20_000)
                    {
                        self.operation = None;
                        self.epoch += 1;
                        self.set_status(CaptureStatus::Error, false);
                        return Some(Transition::Failed { action: CaptureAction::Start, error: "The collector did not produce a fresh snapshot. Try starting monitoring again.".into() });
                    }
                }
                CaptureAction::Stop => {
                    if operation.accepted_at.is_some()
                        && matches!(observation, Observation::Unavailable)
                    {
                        self.operation = None;
                        self.epoch += 1;
                        self.set_status(CaptureStatus::Stopped, false);
                        return Some(Transition::Stopped);
                    }
                    if operation
                        .accepted_at
                        .is_some_and(|start| now.saturating_sub(start) >= 10_000)
                    {
                        self.operation = None;
                        self.epoch += 1;
                        self.set_status(CaptureStatus::Running, true);
                        return Some(Transition::Failed {
                            action: CaptureAction::Stop,
                            error:
                                "The collector is still responding. Try stopping monitoring again."
                                    .into(),
                        });
                    }
                }
            }
            return None;
        }
        if matches!(observation, Observation::Ready) {
            // Finding an already-running collector is not a new start operation.
            self.set_status(CaptureStatus::Running, true);
        } else if self.view.connected {
            self.set_status(CaptureStatus::Error, false);
            return Some(Transition::Interrupted);
        }
        None
    }

    pub fn shutdown(&mut self) {
        self.closing = true;
        self.epoch += 1;
        self.operation = None;
        self.set_status(CaptureStatus::Stopping, self.view.connected);
    }

    pub fn cancel_shutdown(&mut self) {
        self.closing = false;
        self.epoch += 1;
        self.set_status(
            if self.view.connected {
                CaptureStatus::Running
            } else {
                CaptureStatus::Error
            },
            self.view.connected,
        );
    }

    fn set_status(&mut self, status: CaptureStatus, connected: bool) {
        if (self.view.capture_status, self.view.connected) != (status, connected) {
            self.view.capture_status = status;
            self.view.connected = connected;
            self.view.capture_revision += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn running() -> CaptureLifecycle {
        let mut capture = CaptureLifecycle::default();
        capture.observe(capture.epoch(), Observation::Ready, 0);
        assert!(capture.snapshot().connected);
        capture
    }

    #[test]
    fn start_is_pending_and_duplicate_requests_do_not_launch_again() {
        let mut capture = CaptureLifecycle::default();
        assert!(capture.begin(CaptureAction::Start).is_some());
        assert_eq!(capture.snapshot().capture_status, CaptureStatus::Starting);
        assert!(!capture.snapshot().connected);
        assert!(capture.begin(CaptureAction::Start).is_none());
        assert!(capture.begin(CaptureAction::Stop).is_none());
    }

    #[test]
    fn uac_wait_has_no_readiness_timeout_until_launch_returns() {
        let mut capture = CaptureLifecycle::default();
        let ticket = capture.begin(CaptureAction::Start).unwrap();
        assert_eq!(
            capture.observe(ticket, Observation::Unavailable, 300_000),
            None
        );
        assert_eq!(capture.snapshot().capture_status, CaptureStatus::Starting);
        assert_eq!(capture.complete(ticket, Ok(()), 300_000), None);
        assert_eq!(capture.observe(ticket, Observation::Waiting, 319_999), None);
        assert_eq!(capture.snapshot().capture_status, CaptureStatus::Starting);
        assert_eq!(
            capture.observe(ticket, Observation::Ready, 320_000),
            Some(Transition::Started)
        );
        assert_eq!(capture.snapshot().capture_status, CaptureStatus::Running);
    }

    #[test]
    fn successful_launch_is_not_a_successful_capture_and_missing_readiness_fails_once() {
        let mut capture = CaptureLifecycle::default();
        let ticket = capture.begin(CaptureAction::Start).unwrap();
        assert_eq!(capture.complete(ticket, Ok(()), 1_000), None);
        assert!(!capture.snapshot().connected);
        assert_eq!(capture.snapshot().capture_status, CaptureStatus::Starting);
        assert!(matches!(
            capture.observe(ticket, Observation::Unavailable, 21_000),
            Some(Transition::Failed {
                action: CaptureAction::Start,
                ..
            })
        ));
        assert_eq!(capture.snapshot().capture_status, CaptureStatus::Error);
        assert_eq!(
            capture.observe(capture.epoch(), Observation::Unavailable, 22_000),
            None
        );
    }

    #[test]
    fn stopping_waits_for_acknowledgement_and_a_disconnected_collector() {
        let mut capture = running();
        let ticket = capture.begin(CaptureAction::Stop).unwrap();
        assert_eq!(capture.snapshot().capture_status, CaptureStatus::Stopping);
        assert_eq!(capture.observe(ticket, Observation::Unavailable, 1), None);
        capture.complete(ticket, Ok(()), 2);
        assert_eq!(capture.observe(ticket, Observation::Ready, 3), None);
        assert_eq!(capture.snapshot().capture_status, CaptureStatus::Stopping);
        assert_eq!(
            capture.observe(ticket, Observation::Unavailable, 4),
            Some(Transition::Stopped)
        );
        assert!(!capture.snapshot().connected);
        assert!(capture.begin(CaptureAction::Stop).is_none());
    }

    #[test]
    fn a_failed_stop_does_not_claim_capture_stopped() {
        let mut capture = running();
        let ticket = capture.begin(CaptureAction::Stop).unwrap();
        assert_eq!(
            capture.complete(ticket, Err("Access denied".into()), 1),
            Some(Transition::Failed {
                action: CaptureAction::Stop,
                error: "Access denied".into()
            })
        );
        assert!(capture.snapshot().connected);
        assert_eq!(capture.snapshot().capture_status, CaptureStatus::Running);
    }

    #[test]
    fn a_poll_started_before_stop_cannot_restore_running_state() {
        let mut capture = running();
        let old_epoch = capture.epoch();
        let ticket = capture.begin(CaptureAction::Stop).unwrap();
        capture.complete(ticket, Ok(()), 1);
        capture.observe(ticket, Observation::Unavailable, 2);
        let stopped = capture.snapshot();
        assert_eq!(capture.observe(old_epoch, Observation::Ready, 3), None);
        assert_eq!(capture.snapshot(), stopped);
    }

    #[test]
    fn external_collectors_attach_silently_and_an_outage_is_reported_once() {
        let mut capture = CaptureLifecycle::default();
        assert_eq!(
            capture.observe(capture.epoch(), Observation::Ready, 0),
            None
        );
        assert!(capture.snapshot().connected);
        assert_eq!(
            capture.observe(capture.epoch(), Observation::Unavailable, 1),
            Some(Transition::Interrupted)
        );
        assert!(!capture.snapshot().connected);
        assert_eq!(
            capture.observe(capture.epoch(), Observation::Unavailable, 2),
            None
        );
    }

    #[test]
    fn shutdown_invalidates_a_late_elevation_result_and_disables_new_requests() {
        let mut capture = CaptureLifecycle::default();
        let ticket = capture.begin(CaptureAction::Start).unwrap();
        capture.shutdown();
        let closing = capture.snapshot();
        assert_eq!(capture.complete(ticket, Ok(()), 1), None);
        assert_eq!(capture.observe(ticket, Observation::Ready, 2), None);
        assert_eq!(capture.snapshot(), closing);
        assert!(capture.begin(CaptureAction::Start).is_none());
    }

    #[test]
    fn a_failed_shutdown_keeps_lumetally_available_to_retry_stopping() {
        let mut capture = running();
        capture.shutdown();
        capture.cancel_shutdown();
        assert!(capture.snapshot().connected);
        assert_eq!(capture.snapshot().capture_status, CaptureStatus::Running);
        assert!(capture.begin(CaptureAction::Stop).is_some());
    }
}
