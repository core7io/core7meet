/**
 * The meeting page's code, which carries RealtimeKit: most of the app's bytes.
 * App loads it for a call; the room page fetches it ahead of a join.
 */
export const loadMeetingPage = () => import('./MeetingPage')
