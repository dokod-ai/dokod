# Controls and click-to-reply

## 1. Toggle controls and buttons

- Put the options of one group in a single bordered track, so that the unselected options also look clickable.
- When a page has two or more toggle groups, write what each group switches in front of it, for example "State" or "Background".
- For an action such as "Reset", use a separate button and place it outside the track.

When the page is opened standalone, the host does not inject the variables used in these styles. Write the styles into the file together with the fallback variables from the [basic skeleton](theme-and-template.md#2-basic-skeleton).

```css
.controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
.control { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.control-label { color: var(--text-tertiary); font-size: 13px; }
.seg {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border-1);
  border-radius: var(--radius-control);
  background: var(--surface-inset);
}
.seg button,
.btn {
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: calc(var(--radius-control) - 2px);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  cursor: pointer;
}
.seg button:hover { background: var(--transparency-hover); color: var(--text-primary); }
.seg button[aria-pressed="true"],
.btn {
  border-color: var(--border-2);
  background: var(--card);
  color: var(--text-primary);
}
.btn { border-radius: var(--radius-control); }
.btn:hover { background: var(--muted); }
```

```html
<div class="controls">
  <div class="control" role="group" aria-labelledby="state-label">
    <span class="control-label" id="state-label">State</span>
    <div class="seg">
      <button type="button" aria-pressed="true">Default</button>
      <button type="button" aria-pressed="false">Hover</button>
      <button type="button" aria-pressed="false">Pressed</button>
    </div>
  </div>
  <button type="button" class="btn">Reset</button>
</div>
```

## 2. Click to prefill or send feedback

The host bridge injects the reply capability into inline pages. You can use it to collect a preference between options, further comments, or form content. By default, use `prefill`, which fills the content into the input box for the user to edit. Use `send` when the content is already complete and a click means submit: one click sends it directly as the user's message, and the draft in the input box is kept. When you need formal confirmation or authorization, keep using the current session's flow for asking questions.

Write the text to send as one message that makes sense when read on its own. It can be at most 10,000 characters long and must not start with `/`. The label of a button that uses `send` must let the user see that a click submits.

### Declarative attributes (preferred for static options)

For a button with fixed content, write the `data-dokod-reply` attribute. No handwritten JS is needed. `data-dokod-reply-mode` can be `prefill` (the default) or `send`:

```html
<div class="controls">
  <button
    type="button"
    class="btn"
    data-dokod-reply="Go with option B: two-column card layout, keep the filter bar"
    data-dokod-reply-mode="send"
  >Go with option B</button>
  <button type="button" class="btn" data-dokod-reply="Adjust this in option B:">Add comments</button>
</div>
```

### Dynamic JS calls (multiple selection or form summary)

When the text has to be assembled from what is currently filled in or selected, call `window.dokod.reply({ text, mode })` in the button's click event. The iframe does not fire the form's `submit` event, so write `type="button"` on the button, and check required fields with `reportValidity()` before sending:

```html
<form id="meeting">
  <label>Time <input name="time" required></label>
  <label>Attendees <input name="people" required></label>
  <button type="button" class="btn" id="submit">Confirm</button>
</form>
<script>
  const form = document.getElementById("meeting");
  const submit = document.getElementById("submit");
  submit.disabled = !window.dokod?.reply;
  submit.addEventListener("click", () => {
    if (!form.reportValidity()) return;
    const { time, people } = Object.fromEntries(new FormData(form));
    window.dokod.reply({ mode: "send", text: `Meeting plan\nTime: ${time}\nAttendees: ${people}` });
  });
</script>
```

### Send results and the fallback when opened standalone

- **Send results**: The message appearing in the session is the feedback, and dokod tells the user when sending fails. By default, do not add status text to the page. When the page needs to change with the result, `await window.dokod.reply(...)` gives `{ ok: true }` or `{ ok: false, reason, message }`, and `message` can be shown directly. When `reason` is `unconfirmed`, the message may already have been sent, so do not resend it automatically.
- **Fallback without the host bridge**: `window.dokod` does not exist in preview screenshots, in the standalone preview in the sidebar, in a downloaded copy opened locally, or in external IM. Disable the send button at initialization as in the example above, and keep the rest of the page usable as normal.
