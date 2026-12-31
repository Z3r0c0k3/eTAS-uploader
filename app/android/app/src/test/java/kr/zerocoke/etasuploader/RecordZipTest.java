package kr.zerocoke.etasuploader;

import static kr.zerocoke.etasuploader.RecordZip.Format.GNC_2000;
import static kr.zerocoke.etasuploader.RecordZip.Format.ITR_100L;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.util.Arrays;
import java.util.Collections;
import java.util.zip.ZipFile;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class RecordZipTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();

    private RecordZip.Source source(String name, String contents) throws IOException {
        File file = temp.newFile();
        byte[] data = contents.getBytes(StandardCharsets.UTF_8);
        Files.write(file.toPath(), data);
        MessageDigest hash = RecordZip.sha256();
        hash.update(data);
        return new RecordZip.Source(file, name, RecordZip.hex(hash));
    }

    @Test
    public void flattensAndDeduplicatesWhileKeepingOriginalBytes() throws Exception {
        RecordZip.Source first = source("한글.TXT", "first");
        RecordZip.Source duplicate = source(Normalizer.normalize("한글.txt", Normalizer.Form.NFD), "first");
        RecordZip.Source second = source("second.txt", "second");
        File output = temp.newFile();
        RecordZip archive = RecordZip.create(output, Arrays.asList(first, duplicate, second), ITR_100L);
        assertEquals(2, archive.fileCount);
        try (ZipFile zip = new ZipFile(output)) {
            assertEquals(2, zip.size());
            assertArrayEquals(Files.readAllBytes(first.file.toPath()), zip.getInputStream(zip.getEntry("한글.TXT")).readAllBytes());
            assertArrayEquals(Files.readAllBytes(second.file.toPath()), zip.getInputStream(zip.getEntry("second.txt")).readAllBytes());
        }
        MessageDigest hash = RecordZip.sha256();
        hash.update(Files.readAllBytes(output.toPath()));
        assertEquals(RecordZip.hex(hash), archive.sha256);
        assertEquals(archive.sha256, RecordZip.create(temp.newFile(), Arrays.asList(first, second), ITR_100L).sha256);
    }

    @Test
    public void archivesD20SiblingsWithOriginalNamesAndDeduplicates() throws Exception {
        RecordZip.Source first = source("20261213.D20", "raw1");
        RecordZip.Source second = source("20261214.d20", "raw2");
        File output = temp.newFile(GNC_2000.archiveName);
        assertEquals("GNC.zip", output.getName());
        RecordZip archive = RecordZip.create(output, Arrays.asList(first, second, source("20261214.D20", "raw2")), GNC_2000);
        assertEquals(2, archive.fileCount);
        try (ZipFile zip = new ZipFile(output)) {
            assertEquals(2, zip.size());
            assertArrayEquals(Files.readAllBytes(first.file.toPath()), zip.getInputStream(zip.getEntry(first.name)).readAllBytes());
            assertArrayEquals(Files.readAllBytes(second.file.toPath()), zip.getInputStream(zip.getEntry(second.name)).readAllBytes());
        }
    }

    @Test
    public void rejectsMixedDeviceTypesAndConflictingD20Basenames() throws Exception {
        RecordZip.Source d20 = source("day.d20", "raw");
        RecordZip.Source txt = source("day.txt", "converted");
        assertThrows(IOException.class, () -> RecordZip.create(temp.newFile(), Arrays.asList(d20, txt), GNC_2000));
        assertThrows(IOException.class, () -> RecordZip.create(temp.newFile(), Arrays.asList(txt, d20), ITR_100L));
        assertThrows(IOException.class, () -> RecordZip.create(temp.newFile(), Arrays.asList(d20, source("DAY.D20", "other")), GNC_2000));
        assertThrows(IOException.class, () -> RecordZip.create(temp.newFile(), Arrays.asList(d20, source("day.dtr", "raw")), GNC_2000));
        assertThrows(IllegalArgumentException.class, () -> RecordZip.Format.valueOf("ECO_DTG_1000"));
    }

    @Test
    public void neverOverwritesConflictingBasenames() throws Exception {
        RecordZip.Source first = source("day.TXT", "first");
        RecordZip.Source second = source("day.txt", "other");
        assertThrows(IOException.class, () -> RecordZip.create(temp.newFile(), Arrays.asList(first, second), ITR_100L));
    }

    @Test
    public void rejectsUnsafeEntriesAndUnexpectedFormats() throws Exception {
        for (String name : Arrays.asList("x\\y.txt", "../day.txt", "x/y.txt", "con.txt", "NUL .txt", "read\nme.txt", "day.dtr")) {
            RecordZip.Source source = source(name, "data");
            assertThrows(IOException.class, () -> RecordZip.create(temp.newFile(), Collections.singletonList(source), ITR_100L));
        }
    }

    @Test
    public void removesTruncatedArchiveAfterCacheChanges() throws Exception {
        RecordZip.Source source = source("day.txt", "before");
        Files.write(source.file.toPath(), new byte[]{ 10, 20 });
        File output = temp.newFile();
        assertThrows(IOException.class, () -> RecordZip.create(output, Collections.singletonList(source), ITR_100L));
        assertFalse(output.exists());
    }

    @Test
    public void cancelledExportStopsWritingEvenWhenMoreDataIsAvailable() {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        assertThrows(java.io.InterruptedIOException.class, () -> RecordZip.copy(
            new ByteArrayInputStream(new byte[10]), output, RecordZip.sha256(), new byte[4], 10,
            () -> output.size() == 0
        ));
        assertEquals(4, output.size());
    }

    @Test
    public void failsBeforeExceedingTotalInputLimit() {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        assertThrows(IOException.class, () -> RecordZip.copy(
            new ByteArrayInputStream(new byte[5]), out, RecordZip.sha256(), new byte[4], 4
        ));
        assertEquals(4, out.size());
    }
}
