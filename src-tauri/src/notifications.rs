use serde::Serialize;
use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Tone {
    Info,
    Success,
    Error,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum NotificationAction {
    OpenFolder(PathBuf),
}

#[derive(Clone, Eq, PartialEq)]
pub struct NotificationRequest {
    pub key: String,
    pub title: String,
    pub body: String,
    pub tone: Tone,
    pub action: Option<NotificationAction>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopNotification {
    pub id: u64,
    pub title: String,
    pub body: String,
    pub tone: Tone,
    pub action_label: Option<String>,
}

#[derive(Default)]
pub struct NotificationQueue {
    ready: bool,
    next_id: u64,
    current: Option<VisibleNotification>,
    pending: VecDeque<QueuedNotification>,
    errors: HashMap<String, String>,
}

struct QueuedNotification {
    request: NotificationRequest,
    payload: DesktopNotification,
}
struct VisibleNotification {
    notification: QueuedNotification,
    expires_at: u64,
}

fn fingerprint(request: &NotificationRequest) -> String {
    format!("{}\n{}", request.title, request.body)
}

impl NotificationQueue {
    pub fn push(&mut self, mut request: NotificationRequest, now: u64) -> bool {
        request.body = request
            .body
            .chars()
            .filter(|character| *character != '\0')
            .take(320)
            .collect();
        let signature = fingerprint(&request);
        if request.tone == Tone::Error && self.errors.get(&request.key) == Some(&signature) {
            return false;
        }
        if self
            .current
            .as_ref()
            .is_some_and(|current| current.notification.request == request)
            || self
                .pending
                .iter()
                .any(|pending| pending.request == request)
        {
            return false;
        }
        if request.tone == Tone::Error {
            self.errors.insert(request.key.clone(), signature);
        } else {
            self.resolve(&request.key);
        }
        if self.pending.len() + usize::from(self.current.is_some()) >= 6 {
            let index = self
                .pending
                .iter()
                .position(|pending| pending.request.tone != Tone::Error)
                .unwrap_or(0);
            if let Some(removed) = self.pending.remove(index) {
                if removed.request.tone == Tone::Error
                    && self.errors.get(&removed.request.key) == Some(&fingerprint(&removed.request))
                {
                    self.errors.remove(&removed.request.key);
                }
            }
        }
        self.next_id += 1;
        let payload = DesktopNotification {
            id: self.next_id,
            title: request.title.clone(),
            body: request.body.clone(),
            tone: request.tone,
            action_label: request.action.as_ref().map(|_| "Open folder".into()),
        };
        self.pending
            .push_back(QueuedNotification { request, payload });
        self.show_next(now);
        true
    }
    pub fn ready(&mut self, now: u64) {
        self.ready = true;
        self.show_next(now);
    }
    pub fn current(&self) -> Option<&DesktopNotification> {
        self.current
            .as_ref()
            .map(|current| &current.notification.payload)
    }
    pub fn dismiss(&mut self, id: u64, now: u64) -> bool {
        if !self.current().is_some_and(|notice| notice.id == id) {
            return false;
        }
        self.current = None;
        self.show_next(now);
        true
    }
    pub fn tick(&mut self, now: u64) -> bool {
        if let Some(current) = &self.current {
            if now >= current.expires_at {
                return self.dismiss(current.notification.payload.id, now);
            }
        }
        false
    }
    pub fn resolve(&mut self, key: &str) {
        self.errors.remove(key);
    }
    pub fn action(&self, id: u64) -> Option<NotificationAction> {
        self.current
            .as_ref()
            .filter(|current| current.notification.payload.id == id)?
            .notification
            .request
            .action
            .clone()
    }
    pub fn clear(&mut self) {
        self.current = None;
        self.pending.clear();
        self.errors.clear();
    }

    fn show_next(&mut self, now: u64) {
        if !self.ready || self.current.is_some() {
            return;
        }
        if let Some(notification) = self.pending.pop_front() {
            let lifetime = if notification.payload.tone == Tone::Error {
                10_000
            } else {
                6_000
            };
            self.current = Some(VisibleNotification {
                notification,
                expires_at: now.saturating_add(lifetime),
            });
        }
    }
}

#[derive(Clone, Copy)]
pub struct WorkArea {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Eq, PartialEq)]
pub struct PopupPlacement {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

pub fn popup_placement(area: WorkArea, scale: f64, tray: Option<(i32, i32)>) -> PopupPlacement {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    let margin = ((16.0 * scale).round() as u32)
        .min(area.width.saturating_sub(1) / 2)
        .min(area.height.saturating_sub(1) / 2);
    let width = ((380.0 * scale).round() as u32)
        .min(area.width.saturating_sub(2 * margin))
        .max(1);
    let height = ((150.0 * scale).round() as u32)
        .min(area.height.saturating_sub(2 * margin))
        .max(1);
    let left = i64::from(area.x) + i64::from(margin);
    let top = i64::from(area.y) + i64::from(margin);
    let right = i64::from(area.x) + i64::from(area.width) - i64::from(margin) - i64::from(width);
    let bottom = i64::from(area.y) + i64::from(area.height) - i64::from(margin) - i64::from(height);
    let (mut x, mut y) = (right, bottom);
    if let Some((tray_x, tray_y)) = tray {
        if tray_x < area.x {
            x = left;
            y = (i64::from(tray_y) - i64::from(height)).clamp(top, bottom);
        } else if i64::from(tray_x) >= i64::from(area.x) + i64::from(area.width) {
            y = (i64::from(tray_y) - i64::from(height)).clamp(top, bottom);
        } else if tray_y < area.y {
            y = top;
            x = (i64::from(tray_x) - i64::from(width) + i64::from(margin)).clamp(left, right);
        } else if i64::from(tray_y) >= i64::from(area.y) + i64::from(area.height) {
            x = (i64::from(tray_x) - i64::from(width) + i64::from(margin)).clamp(left, right);
        }
    }
    PopupPlacement {
        x: x.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        y: y.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
        width,
        height,
    }
}

pub fn export_notification(path: Option<&str>) -> Option<NotificationRequest> {
    let path = PathBuf::from(path?);
    Some(NotificationRequest {
        key: format!("export:{}", path.display()),
        title: "Usage report exported.".into(),
        body: path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
        tone: Tone::Success,
        action: Some(NotificationAction::OpenFolder(path)),
    })
}
pub fn retention_notification(previous: u32, days: u32) -> Option<NotificationRequest> {
    (previous != days).then(|| NotificationRequest {
        key: "retention".into(),
        title: "History retention updated.".into(),
        body: format!(
            "Keep up to {days} {} of traffic history.",
            if days == 1 { "day" } else { "days" }
        ),
        tone: Tone::Success,
        action: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn notice(key: &str, tone: Tone) -> NotificationRequest {
        NotificationRequest {
            key: key.into(),
            title: "Usage report exported.".into(),
            body: "lumetally-five.csv".into(),
            tone,
            action: None,
        }
    }

    #[test]
    fn expiry_starts_when_the_popup_is_ready_not_when_it_is_queued() {
        let mut queue = NotificationQueue::default();
        assert!(queue.push(notice("export", Tone::Success), 0));
        assert!(queue.current().is_none());
        assert!(!queue.tick(60_000));
        queue.ready(60_000);
        assert_eq!(queue.current().unwrap().title, "Usage report exported.");
        assert!(!queue.tick(65_999));
        assert!(queue.tick(66_000));
        assert!(queue.current().is_none());
    }

    #[test]
    fn stale_dismissals_and_actions_cannot_affect_a_newer_notification() {
        let mut queue = NotificationQueue::default();
        queue.ready(0);
        assert!(queue.push(notice("one", Tone::Success), 0));
        let first = queue.current().unwrap().id;
        let mut next = notice("two", Tone::Success);
        next.action = Some(NotificationAction::OpenFolder(PathBuf::from(
            "C:\\Exports\\report.csv",
        )));
        assert!(queue.push(next, 1));
        assert!(queue.dismiss(first, 2));
        let second = queue.current().unwrap().id;
        assert_ne!(first, second);
        assert!(!queue.dismiss(first, 3));
        assert!(queue.action(first).is_none());
        assert_eq!(queue.current().unwrap().id, second);
        assert!(matches!(
            queue.action(second),
            Some(NotificationAction::OpenFolder(_))
        ));
    }

    #[test]
    fn repeated_polling_errors_stay_deduplicated_after_dismissal_until_recovery() {
        let mut queue = NotificationQueue::default();
        queue.ready(0);
        assert!(queue.push(notice("history-query", Tone::Error), 0));
        let id = queue.current().unwrap().id;
        assert!(!queue.push(notice("history-query", Tone::Error), 1));
        queue.dismiss(id, 2);
        assert!(!queue.push(notice("history-query", Tone::Error), 30_000));
        queue.resolve("history-query");
        assert!(queue.push(notice("history-query", Tone::Error), 30_001));
    }

    #[test]
    fn duplicate_successes_are_suppressed_only_while_pending_or_visible() {
        let mut queue = NotificationQueue::default();
        queue.ready(0);
        assert!(queue.push(notice("export", Tone::Success), 0));
        assert!(!queue.push(notice("export", Tone::Success), 1));
        let id = queue.current().unwrap().id;
        queue.dismiss(id, 2);
        assert!(queue.push(notice("export", Tone::Success), 3));
    }

    #[test]
    fn each_queued_notification_gets_its_own_visible_lifetime() {
        let mut queue = NotificationQueue::default();
        queue.ready(0);
        queue.push(notice("one", Tone::Success), 0);
        queue.push(notice("two", Tone::Success), 1);
        assert!(queue.tick(6_000));
        assert!(queue.current().is_some());
        assert!(!queue.tick(11_999));
        assert!(queue.tick(12_000));
        assert!(queue.current().is_none());
    }

    #[test]
    fn the_queue_is_bounded_and_shutdown_clears_all_popups() {
        let mut queue = NotificationQueue::default();
        queue.ready(0);
        for i in 0..100 {
            queue.push(notice(&format!("export-{i}"), Tone::Success), 0);
        }
        let mut delivered = 0;
        while let Some(id) = queue.current().map(|notice| notice.id) {
            delivered += 1;
            assert!(queue.dismiss(id, 1));
        }
        assert!(delivered > 0 && delivered <= 6);
        queue.push(notice("last", Tone::Success), 2);
        queue.clear();
        assert!(queue.current().is_none());
        assert!(!queue.tick(60_000));
    }

    #[test]
    fn native_action_paths_never_cross_the_notification_ipc_boundary() {
        let mut queue = NotificationQueue::default();
        queue.ready(0);
        let mut request = notice("export", Tone::Success);
        request.action = Some(NotificationAction::OpenFolder(PathBuf::from(
            "C:\\Private\\report.csv",
        )));
        queue.push(request, 0);
        let payload = serde_json::to_value(queue.current().unwrap()).unwrap();
        assert_eq!(payload["actionLabel"], "Open folder");
        assert!(payload.get("action").is_none());
        assert!(!payload.to_string().contains("Private"));
    }

    #[test]
    fn placement_uses_the_work_area_and_monitor_scale_instead_of_covering_the_taskbar() {
        assert_eq!(
            popup_placement(
                WorkArea {
                    x: 0,
                    y: 0,
                    width: 1920,
                    height: 1040
                },
                1.25,
                None
            ),
            PopupPlacement {
                x: 1425,
                y: 832,
                width: 475,
                height: 188
            }
        );
        assert_eq!(
            popup_placement(
                WorkArea {
                    x: -1920,
                    y: -200,
                    width: 1920,
                    height: 1040
                },
                1.0,
                None
            ),
            PopupPlacement {
                x: -396,
                y: 674,
                width: 380,
                height: 150
            }
        );
    }

    #[test]
    fn placement_handles_top_and_left_taskbars_and_clamps_small_work_areas() {
        let top = popup_placement(
            WorkArea {
                x: 0,
                y: 48,
                width: 1920,
                height: 1032,
            },
            1.0,
            Some((1850, 24)),
        );
        assert_eq!(top.y, 64);
        let left = popup_placement(
            WorkArea {
                x: 48,
                y: 0,
                width: 1872,
                height: 1080,
            },
            1.0,
            Some((24, 1000)),
        );
        assert_eq!(left.x, 64);
        let small = popup_placement(
            WorkArea {
                x: -100,
                y: -50,
                width: 200,
                height: 100,
            },
            2.0,
            None,
        );
        assert!(small.x >= -100 && small.y >= -50);
        assert!(small.x as i64 + i64::from(small.width) <= 100);
        assert!(small.y as i64 + i64::from(small.height) <= 50);
    }

    #[test]
    fn only_a_completed_export_gets_a_success_notice_and_a_native_folder_action() {
        assert!(export_notification(None).is_none());
        let notice = export_notification(Some("C:\\Exports\\lumetally-five.csv")).unwrap();
        assert_eq!(notice.title, "Usage report exported.");
        assert_eq!(notice.body, "lumetally-five.csv");
        assert_eq!(notice.tone, Tone::Success);
        assert_eq!(
            notice.action,
            Some(NotificationAction::OpenFolder(PathBuf::from(
                "C:\\Exports\\lumetally-five.csv"
            )))
        );
    }

    #[test]
    fn unchanged_retention_is_silent_and_changes_describe_the_applied_policy() {
        assert!(retention_notification(7, 7).is_none());
        let notice = retention_notification(7, 30).unwrap();
        assert_eq!(notice.title, "History retention updated.");
        assert_eq!(notice.tone, Tone::Success);
        assert!(notice.body.contains("30 days"));
    }
}
