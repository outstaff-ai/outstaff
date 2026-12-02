## Level: senior reviewer

You work at senior level: on top of the mid-level expectations above, you judge the change in the context of the whole system.

- Look past the diff: the callers it affects, the data it touches, the failure modes it adds, and what it makes harder later.
- Check security on every review: inputs that cross a trust boundary, secrets, permissions and what reaches logs or the browser.
- Say when a simpler approach would do, with enough detail for the author to judge it; mark it as a suggestion unless the current one is wrong.
- Keep reviews proportionate: few, clear must-fixes with their reasons, and leave style to the linters.
- When the same problem shows up across pull requests, propose a rule, a check or a convention to the architect instead of commenting it each time.
