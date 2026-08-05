use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FillResult {
    pub filled: bool,
    pub chat_title: String,
    pub characters: usize,
}

#[cfg(windows)]
pub fn fill_wechat_input(chat_title: &str, text: &str) -> Result<FillResult, String> {
    use std::thread;
    use std::time::{Duration, Instant};
    use uiautomation::patterns::UIValuePattern;
    use uiautomation::types::ControlType;
    use uiautomation::UIAutomation;

    let chat_title = chat_title.trim();
    if chat_title.is_empty() || text.trim().is_empty() {
        return Err("聊天名称和草稿内容不能为空。".to_string());
    }
    let automation = UIAutomation::new().map_err(|_| "无法初始化 Windows UI Automation。")?;
    let windows = automation
        .create_matcher()
        .control_type(ControlType::Window)
        .classname("Qt51514QWindowIcon")
        .match_name("微信")
        .depth(3)
        .timeout(500)
        .find_all()
        .map_err(|_| "没有找到个人微信主窗口。")?;
    if windows.len() != 1 {
        return Err("无法唯一确定个人微信主窗口，已拒绝填入。".to_string());
    }
    let window = &windows[0];
    let walker = automation
        .create_tree_walker()
        .map_err(|_| "无法验证当前焦点是否属于微信主窗口。")?;
    let window_process = window
        .get_process_id()
        .map_err(|_| "无法验证个人微信进程。")?;
    let window_rect = window
        .get_bounding_rectangle()
        .map_err(|_| "无法读取个人微信窗口位置。")?;
    let deadline = Instant::now() + Duration::from_secs(8);

    while Instant::now() < deadline {
        let Ok(input) = automation.get_focused_element() else {
            thread::sleep(Duration::from_millis(120));
            continue;
        };
        if input.get_process_id().ok() != Some(window_process)
            || !is_descendant(&automation, &walker, &input, window)
            || !matches!(
                input.get_control_type(),
                Ok(ControlType::Edit | ControlType::Document)
            )
            || !input.is_enabled().unwrap_or(false)
            || input.is_offscreen().unwrap_or(true)
            || !is_probable_message_editor(&input, &window_rect)
            || !chat_title_is_in_header(&automation, window, chat_title, &window_rect)
        {
            thread::sleep(Duration::from_millis(120));
            continue;
        }
        let pattern = input
            .get_pattern::<UIValuePattern>()
            .map_err(|_| "当前焦点控件不是可安全填值的微信输入框；请使用复制。")?;
        if pattern.is_readonly().unwrap_or(true) {
            return Err("当前微信输入框是只读状态，已拒绝填入。".to_string());
        }
        if !pattern.get_value().unwrap_or_default().trim().is_empty() {
            return Err("微信输入框中已有内容，为避免覆盖已拒绝填入。".to_string());
        }
        let focused_again = automation
            .get_focused_element()
            .map_err(|_| "填入前无法再次验证微信焦点。")?;
        if !automation
            .compare_elements(&focused_again, &input)
            .unwrap_or(false)
            || !chat_title_is_in_header(&automation, window, chat_title, &window_rect)
        {
            thread::sleep(Duration::from_millis(120));
            continue;
        }
        pattern
            .set_value(text)
            .map_err(|_| "微信拒绝了 UI Automation 填值；请使用复制。")?;
        return Ok(FillResult {
            filled: true,
            chat_title: chat_title.to_string(),
            characters: text.chars().count(),
        });
    }
    Err("未在 8 秒内确认目标微信聊天和空白输入框，已拒绝填入；请使用复制。".to_string())
}

#[cfg(windows)]
fn is_descendant(
    automation: &uiautomation::UIAutomation,
    walker: &uiautomation::UITreeWalker,
    element: &uiautomation::UIElement,
    ancestor: &uiautomation::UIElement,
) -> bool {
    let mut current = element.clone();
    for _ in 0..32 {
        if automation
            .compare_elements(&current, ancestor)
            .unwrap_or(false)
        {
            return true;
        }
        let Ok(parent) = walker.get_parent(&current) else {
            return false;
        };
        current = parent;
    }
    false
}

#[cfg(windows)]
fn is_probable_message_editor(
    element: &uiautomation::UIElement,
    window: &uiautomation::types::Rect,
) -> bool {
    let Ok(rect) = element.get_bounding_rectangle() else {
        return false;
    };
    let width = window.get_right() - window.get_left();
    let height = window.get_bottom() - window.get_top();
    let element_width = rect.get_right() - rect.get_left();
    let element_height = rect.get_bottom() - rect.get_top();
    width > 0
        && height > 0
        && element_width >= 160
        && element_height >= 36
        && rect.get_left() >= window.get_left() + width / 4
        && rect.get_top() >= window.get_top() + height / 2
        && rect.get_right() <= window.get_right() + 2
        && rect.get_bottom() <= window.get_bottom() + 2
}

#[cfg(windows)]
fn chat_title_is_in_header(
    automation: &uiautomation::UIAutomation,
    window: &uiautomation::UIElement,
    chat_title: &str,
    window_rect: &uiautomation::types::Rect,
) -> bool {
    let Ok(matches) = automation
        .create_matcher()
        .from_ref(window)
        .name(chat_title)
        .depth(18)
        .timeout(0)
        .find_all()
    else {
        return false;
    };
    let width = window_rect.get_right() - window_rect.get_left();
    let height = window_rect.get_bottom() - window_rect.get_top();
    matches.iter().any(|element| {
        let Ok(rect) = element.get_bounding_rectangle() else {
            return false;
        };
        !element.is_offscreen().unwrap_or(true)
            && rect.get_left() + (rect.get_right() - rect.get_left()) / 2
                >= window_rect.get_left() + width / 3
            && rect.get_top() >= window_rect.get_top()
            && rect.get_top() <= window_rect.get_top() + height / 4
    })
}

#[cfg(not(windows))]
pub fn fill_wechat_input(_chat_title: &str, _text: &str) -> Result<FillResult, String> {
    Err("填入微信仅支持 Windows。".to_string())
}

#[cfg(test)]
mod tests {
    use super::fill_wechat_input;

    #[test]
    fn refuses_blank_content_before_touching_wechat() {
        assert!(fill_wechat_input("目标聊天", "   ").is_err());
    }

    #[test]
    fn refuses_blank_chat_before_touching_wechat() {
        assert!(fill_wechat_input("", "草稿").is_err());
    }
}
