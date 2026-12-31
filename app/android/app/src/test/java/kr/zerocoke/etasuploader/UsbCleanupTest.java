package kr.zerocoke.etasuploader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class UsbCleanupTest {
    private static class FakeDrive implements UsbCleanup.Drive {
        final Map<String, byte[]> files = new HashMap<>();
        final List<String> events = new ArrayList<>();
        String readOnly;
        boolean supportsEject = true;

        @Override
        public InputStream open(String id) throws IOException {
            events.add("open " + id);
            if (!files.containsKey(id)) throw new IOException("gone");
            return new ByteArrayInputStream(files.get(id));
        }

        @Override
        public boolean delete(String id) {
            events.add("delete " + id);
            return !id.equals(readOnly) && files.remove(id) != null;
        }

        @Override
        public boolean eject() {
            events.add("eject");
            return supportsEject;
        }
    }

    private final FakeDrive drive = new FakeDrive();
    private final UsbCleanup cleanup = new UsbCleanup(drive);

    private void stage(String fileId, String original, String text) {
        byte[] data = text.getBytes(StandardCharsets.UTF_8);
        drive.files.put(original, data);
        var hash = RecordZip.sha256();
        hash.update(data);
        cleanup.add(fileId, original, data.length, RecordZip.hex(hash));
    }

    @Test
    public void removesOnlySelectedOriginalsAndEjectsLast() throws Exception {
        stage("a", "1/trip.txt", "same");
        stage("b", "2/trip.txt", "same");
        drive.files.put("notes.pdf", new byte[]{ 3 });
        drive.files.put("3/trip.txt", new byte[]{ 4 });
        assertTrue(cleanup.finish(List.of("b", "a")));
        assertEquals(2, cleanup.deletedCount());
        assertEquals(List.of("open 1/trip.txt", "delete 1/trip.txt", "open 2/trip.txt",
            "delete 2/trip.txt", "eject"), drive.events);
        assertTrue(drive.files.containsKey("notes.pdf"));
        assertTrue(drive.files.containsKey("3/trip.txt"));
    }

    @Test
    public void rejectsPartialDuplicateForeignOrEmptySessionsBeforeAnyIo() {
        assertThrows(IOException.class, () -> cleanup.finish(List.of()));
        stage("a", "1.dtr", "one");
        stage("b", "2.dtr", "two");
        assertThrows(IOException.class, () -> cleanup.finish(List.of("a")));
        assertThrows(IOException.class, () -> cleanup.finish(List.of("a", "a")));
        assertThrows(IOException.class, () -> cleanup.finish(List.of("a", "2.dtr")));
        assertTrue(drive.events.isEmpty());
    }

    @Test
    public void leavesChangedAndMissingOriginalsAloneEvenAtSameLength() {
        stage("a", "1.d20", "one");
        for (String changed : List.of("two", "on", "ones", "")) {
            drive.files.put("1.d20", changed.getBytes(StandardCharsets.UTF_8));
            assertThrows(IOException.class, () -> cleanup.finish(List.of("a")));
            assertTrue(drive.files.containsKey("1.d20"));
        }
        drive.files.clear();
        assertThrows(IOException.class, () -> cleanup.finish(List.of("a")));
        assertEquals(0, cleanup.deletedCount());
        assertFalse(drive.events.contains("eject"));
    }

    @Test
    public void stopsOnFirstFailureAndKeepsAnAccuratePartialCount() {
        stage("a", "1.dtr", "one");
        stage("b", "2.dtr", "two");
        stage("c", "3.dtr", "three");
        drive.readOnly = "2.dtr";
        assertThrows(IOException.class, () -> cleanup.finish(List.of("a", "b", "c")));
        assertEquals(1, cleanup.deletedCount());
        assertTrue(drive.files.containsKey("2.dtr"));
        assertTrue(drive.files.containsKey("3.dtr"));
        assertFalse(drive.events.contains("eject"));
    }

    @Test
    public void manualEjectionIsDistinctFromDeletionFailure() throws Exception {
        stage("a", "1.d20", "one");
        drive.supportsEject = false;
        assertFalse(cleanup.finish(List.of("a")));
        assertEquals(1, cleanup.deletedCount());
        assertTrue(drive.events.contains("eject"));
    }
}
