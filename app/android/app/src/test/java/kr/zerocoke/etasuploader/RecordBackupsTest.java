package kr.zerocoke.etasuploader;

import static kr.zerocoke.etasuploader.RecordZip.Format.GNC_2000;
import static kr.zerocoke.etasuploader.RecordZip.Format.ITR_100L;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.GregorianCalendar;
import java.util.List;
import java.util.zip.ZipFile;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class RecordBackupsTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();
    private final Calendar clock = new GregorianCalendar(2026, Calendar.DECEMBER, 31, 23, 59);
    private RecordBackups backups;

    @Before public void setup() {
        backups = new RecordBackups(temp.getRoot(), clock::getTime);
    }

    private RecordZip.Source source(String name, String contents) throws IOException {
        File file = temp.newFile();
        byte[] bytes = contents.getBytes(StandardCharsets.UTF_8);
        Files.write(file.toPath(), bytes);
        MessageDigest digest = RecordZip.sha256();
        digest.update(bytes);
        return new RecordZip.Source(file, name, RecordZip.hex(digest));
    }

    @Test public void deduplicatesRetriesThenRotatesOnlyAfterSuccessfulNewYearSnapshot() throws Exception {
        List<RecordZip.Source> files = Collections.singletonList(source("운행.DTR", "first"));
        String first = backups.save(files).id;
        assertTrue(first.matches("2026-12-[0-9a-f]{64}"));
        assertEquals(first, backups.save(files).id);
        String second = backups.save(Collections.singletonList(source("운행.DTR", "second"))).id;
        File directory = backups.open(first).getParentFile();
        assertEquals(2, directory.list().length);
        assertTrue(files.get(0).file.delete());
        try (ZipFile zip = new ZipFile(new RecordBackups(temp.getRoot()).open(first))) {
            assertArrayEquals("first".getBytes(StandardCharsets.UTF_8), zip.getInputStream(zip.getEntry("운행.DTR")).readAllBytes());
        }

        clock.add(Calendar.MINUTE, 1);
        RecordZip.Source changed = source("운행.DTR", "before");
        Files.write(changed.file.toPath(), "edited".getBytes(StandardCharsets.UTF_8));
        assertThrows(IOException.class, () -> backups.save(Collections.singletonList(changed)));
        assertEquals(2, directory.list().length);
        backups.open(first);
        backups.open(second);

        String next = backups.save(Collections.singletonList(source("운행.DTR", "first"))).id;
        assertTrue(next.startsWith("2027-01-"));
        assertEquals(1, directory.list().length);
        assertThrows(IOException.class, () -> backups.open(first));
        assertThrows(IOException.class, () -> backups.open(second));
        backups.open(next);
        clock.add(Calendar.MINUTE, -1);
        backups.save(Collections.singletonList(source("운행.DTR", "rollback")));
        backups.open(next);
        assertEquals(2, directory.list().length);
    }

    @Test public void flatBackupsAreByteIdenticalToSubmissions() throws Exception {
        for (RecordZip.Format format : Arrays.asList(GNC_2000, ITR_100L)) {
            List<RecordZip.Source> files = Arrays.asList(
                source("한글" + format.extension, "one"), source("day" + format.extension, "two"));
            assertTrue(RecordBackups.canReuse(files, format));
            assertFalse(RecordBackups.canReuse(files, format == GNC_2000 ? ITR_100L : GNC_2000));
            File output = temp.newFile();
            RecordZip.create(output, files, format);
            assertArrayEquals(Files.readAllBytes(output.toPath()), Files.readAllBytes(backups.save(files).file.toPath()));
        }
    }

    @Test public void flatGncTextBackupCanBeSubmittedDirectly() throws Exception {
        RecordZip.Source txt = source("20260101-가상00가0000-S-01-0000000.txt", "############GNC-2000\r\n1");
        List<RecordZip.Source> files = Collections.singletonList(txt);
        assertTrue(RecordBackups.canReuse(files, GNC_2000));
        assertFalse(RecordBackups.canReuse(Arrays.asList(txt, txt), GNC_2000));
        assertFalse(RecordBackups.canReuse(Arrays.asList(txt, source("day.d20", "raw")), GNC_2000));
        assertFalse(RecordBackups.canReuse(Arrays.asList(txt, source("note.txt", "text")), GNC_2000));
        File output = temp.newFile();
        RecordZip.create(output, files, GNC_2000);
        assertArrayEquals(Files.readAllBytes(output.toPath()), Files.readAllBytes(backups.save(files).file.toPath()));
    }

    @Test public void duplicateBasenamesKeepAllOriginalsWithoutOverwriting() throws Exception {
        List<RecordZip.Source> files = Arrays.asList(
            source("trip.TXT", "one"), source("trip.txt", "two"), source("trip.TXT", "one"));
        assertFalse(RecordBackups.canReuse(files, ITR_100L));
        try (ZipFile zip = new ZipFile(backups.save(files).file)) {
            assertEquals(3, zip.size());
            for (int i = 0; i < files.size(); i++) {
                RecordZip.Source source = files.get(i);
                assertArrayEquals(Files.readAllBytes(source.file.toPath()),
                    zip.getInputStream(zip.getEntry((i + 1) + "/" + source.name)).readAllBytes());
            }
        }
    }

    @Test public void rejectsUnsupportedOrUnsafeSnapshots() throws Exception {
        RecordZip.Source first = source("day.dtr", "one");
        assertThrows(IOException.class, () -> backups.save(Collections.emptyList()));
        assertThrows(IOException.class, () -> backups.save(Collections.nCopies(RecordZip.MAX_FILES + 1, first)));
        for (String name : Arrays.asList("a.exe", "a.txt", "a.d20", "../a.dtr", "nul.dtr", "a/b.dtr")) {
            RecordZip.Source other = source(name, "two");
            assertThrows(IOException.class, () -> backups.save(Arrays.asList(first, other)));
        }
    }

    @Test public void rejectsInvalidIdsAndCorruptionAndClearsOnlyOwnedSnapshots() throws Exception {
        backups.clear();
        assertTrue(backups.list().isEmpty());
        RecordZip.Source record = source("day.d20", "one");
        String id = backups.save(Collections.singletonList(record)).id;
        File file = backups.open(id);
        assertThrows(IOException.class, () -> backups.open(null));
        assertThrows(IOException.class, () -> backups.open("../record-backups/" + id));
        Files.write(file.toPath(), new byte[]{1, 2, 3});
        assertThrows(IOException.class, () -> backups.open(id));
        File pending = new File(file.getParentFile(), ".pending.zip");
        File unrelated = new File(file.getParentFile(), "unrelated.zip");
        assertTrue(pending.createNewFile());
        assertTrue(unrelated.createNewFile());
        assertEquals(1, backups.list().size());
        assertEquals(id, backups.list().get(0).id);
        backups.clear();
        assertTrue(backups.list().isEmpty());
        assertFalse(file.exists());
        assertFalse(pending.exists());
        assertTrue(unrelated.exists());
        assertTrue(record.file.exists());
    }
}
