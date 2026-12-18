// Register TaskManager background tasks at the root bundle entry so Android
// headless wakeups and Fast Refresh always find `expo-task-manager` tasks ready.
import "./src/features/locations/tasks/backgroundLocation";
import "expo-router/entry";
