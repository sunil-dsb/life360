// Register TaskManager background tasks at the root bundle entry so Android
// headless wakeups and Fast Refresh always find `expo-task-manager` tasks ready.
import "./src/features/locations/tasks/backgroundLocation";
// BGeo headless task must also be registered at module scope BEFORE
// expo-router/entry (Stage 0 harness pattern) so killed-app wakeups find it.
// Registration itself is skipped unless the Dev shadow flag is on.
import "./src/features/bgeo/tasks/bgeoHeadless";
import "expo-router/entry";
