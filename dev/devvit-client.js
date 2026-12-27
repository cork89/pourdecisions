// Replaces @devvit/web/client in local play. Add ?guest to be logged out, ?day=2026-12-29 to open that day's post.
const q = new URLSearchParams(location.search);
export const context = {username: q.has('guest') ? undefined : q.get('user') || 'you', postData: q.get('day') ? {day: q.get('day')} : undefined};
export const requestExpandedMode = (_, entry) => { location.href = `/${entry}.html${location.search}`; };
export const showLoginPrompt = () => { location.href = location.pathname; };
export const showShareSheet = async o => alert(o.text);
