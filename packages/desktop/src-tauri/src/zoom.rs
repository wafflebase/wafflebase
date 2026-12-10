//! View > Zoom In / Zoom Out / Actual Size: a page zoom per window, kept
//! here because the webview has no getter for it. Each window starts at
//! 100%; the level is forgotten when the window closes.

use std::collections::HashMap;
use std::sync::Mutex;

/// The levels Zoom In and Zoom Out step through, a browser's familiar ones
/// between 50% and 300%.
const LEVELS: [f64; 13] = [
    0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0,
];

pub const ACTUAL_SIZE: f64 = 1.0;

/// Which way a menu command moves the zoom.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    In,
    Out,
}

/// The next level strictly past `current` in `step`'s direction, or the end
/// of the range when there is none. A level off the list snaps onto it.
pub fn step(current: f64, step: Step) -> f64 {
    // Slack for the float comparison with the level `current` came from.
    const EPS: f64 = 1e-6;
    match step {
        Step::In => LEVELS
            .iter()
            .copied()
            .find(|&l| l > current + EPS)
            .unwrap_or(LEVELS[LEVELS.len() - 1]),
        Step::Out => LEVELS
            .iter()
            .rev()
            .copied()
            .find(|&l| l < current - EPS)
            .unwrap_or(LEVELS[0]),
    }
}

/// Each open window's zoom, by label.
#[derive(Default)]
pub struct Zoom(Mutex<HashMap<String, f64>>);

impl Zoom {
    /// Move window `label`'s zoom by `step` (or back to 100% for `None`) and
    /// return the new level.
    pub fn apply(&self, label: &str, step: Option<Step>) -> f64 {
        let mut levels = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let current = levels.get(label).copied().unwrap_or(ACTUAL_SIZE);
        let next = step.map_or(ACTUAL_SIZE, |s| self::step(current, s));
        levels.insert(label.to_string(), next);
        next
    }

    pub fn window_closed(&self, label: &str) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(label);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_through_the_levels_and_stops_at_the_ends() {
        assert_eq!(step(1.0, Step::In), 1.1);
        assert_eq!(step(1.0, Step::Out), 0.9);
        assert_eq!(step(0.67, Step::In), 0.75);
        assert_eq!(step(0.67, Step::Out), 0.5);
        assert_eq!(step(3.0, Step::In), 3.0);
        assert_eq!(step(0.5, Step::Out), 0.5);
        // Off the list: onto the nearest level that way, within the range.
        assert_eq!(step(1.2, Step::In), 1.25);
        assert_eq!(step(1.2, Step::Out), 1.1);
        assert_eq!(step(9.0, Step::Out), 3.0);
        assert_eq!(step(9.0, Step::In), 3.0);
        assert_eq!(step(0.1, Step::Out), 0.5);
        assert_eq!(step(0.1, Step::In), 0.5);
    }

    #[test]
    fn every_window_keeps_its_own_zoom() {
        let zoom = Zoom::default();
        assert_eq!(zoom.apply("main", Some(Step::In)), 1.1);
        assert_eq!(zoom.apply("main", Some(Step::In)), 1.25);
        assert_eq!(zoom.apply("window-1", Some(Step::Out)), 0.9);
        assert_eq!(zoom.apply("main", None), 1.0);
        assert_eq!(zoom.apply("window-1", Some(Step::Out)), 0.8);
        zoom.window_closed("window-1");
        assert_eq!(zoom.apply("window-1", Some(Step::In)), 1.1);
    }

    #[test]
    fn many_steps_stay_in_range() {
        let zoom = Zoom::default();
        for _ in 0..50 {
            zoom.apply("main", Some(Step::In));
        }
        assert_eq!(zoom.apply("main", Some(Step::In)), 3.0);
        for _ in 0..50 {
            zoom.apply("main", Some(Step::Out));
        }
        assert_eq!(zoom.apply("main", Some(Step::Out)), 0.5);
    }
}
