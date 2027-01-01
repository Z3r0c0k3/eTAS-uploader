import Capacitor
import Foundation
import UniformTypeIdentifiers
import UIKit

@objc(ItrFolderPickerPlugin)
public final class ItrFolderPickerPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "ItrFolderPickerPlugin"
    public let jsName = "ItrFolderPicker"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "selectFolder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "releaseSession", returnType: CAPPluginReturnPromise),
    ]

    private let maximumFileCount = 2_000
    private let maximumTotalBytes: Int64 = 512 * 1024 * 1024
    private var pendingSelection: CAPPluginCall?

    @objc override public func load() {
        removeExpiredSessions()
    }

    @objc func selectFolder(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.pendingSelection == nil else {
                call.reject("이미 폴더 선택창이 열려 있습니다", "FOLDER_PICKER_BUSY")
                return
            }
            let picker = UIDocumentPickerViewController(
                forOpeningContentTypes: [UTType.folder],
                asCopy: false
            )
            picker.delegate = self
            picker.allowsMultipleSelection = false
            self.pendingSelection = call
            guard let viewController = self.bridge?.viewController else {
                self.pendingSelection = nil
                call.reject("폴더 선택창을 표시할 수 없습니다", "FOLDER_PICKER_UNAVAILABLE")
                return
            }
            viewController.present(picker, animated: true)
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pendingSelection?.resolve(["cancelled": true])
        pendingSelection = nil
    }

    public func documentPicker(
        _ controller: UIDocumentPickerViewController,
        didPickDocumentsAt urls: [URL]
    ) {
        guard let call = pendingSelection else { return }
        pendingSelection = nil
        guard let folder = urls.first else {
            call.reject("선택한 폴더를 확인할 수 없습니다", "FOLDER_NOT_SELECTED")
            return
        }

        let isGnc = call.getString("deviceType") == "GNC_2000"
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let selection = try self.stageFolder(folder, isGnc: isGnc)
                DispatchQueue.main.async { call.resolve(with: selection) }
            } catch {
                DispatchQueue.main.async {
                    call.reject(error.localizedDescription, "ITR_FOLDER_IMPORT_FAILED", error)
                }
            }
        }
    }

    @objc func readFile(_ call: CAPPluginCall) {
        guard
            let sessionId = canonicalUUID(call.getString("sessionId")),
            let fileId = canonicalUUID(call.getString("fileId"))
        else {
            call.reject("파일 식별자가 올바르지 않습니다", "INVALID_FILE_ID")
            return
        }
        let path = sessionDirectory(sessionId)
            .appendingPathComponent("files", isDirectory: true)
            .appendingPathComponent(fileId, isDirectory: false)

        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let data = try Data(contentsOf: path, options: .mappedIfSafe)
                DispatchQueue.main.async {
                    call.resolve(["data": data.base64EncodedString()])
                }
            } catch {
                DispatchQueue.main.async {
                    call.reject("선택한 운행기록을 읽을 수 없습니다", "ITR_FILE_READ_FAILED", error)
                }
            }
        }
    }

    @objc func releaseSession(_ call: CAPPluginCall) {
        guard let sessionId = canonicalUUID(call.getString("sessionId")) else {
            call.reject("세션 식별자가 올바르지 않습니다", "INVALID_SESSION_ID")
            return
        }
        do {
            try FileManager.default.removeItem(at: sessionDirectory(sessionId))
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            // 이미 정리된 세션은 성공으로 처리한다.
        } catch {
            call.reject("임시 파일을 정리하지 못했습니다", "SESSION_CLEANUP_FAILED", error)
            return
        }
        call.resolve()
    }

    private func stageFolder(_ folder: URL, isGnc: Bool) throws -> FolderSelection {
        let accessed = folder.startAccessingSecurityScopedResource()
        defer {
            if accessed { folder.stopAccessingSecurityScopedResource() }
        }

        let resourceKeys: Set<URLResourceKey> = [
            .isRegularFileKey,
            .fileSizeKey,
            .contentModificationDateKey,
        ]
        guard let enumerator = FileManager.default.enumerator(
            at: folder,
            includingPropertiesForKeys: Array(resourceKeys),
            options: [.skipsHiddenFiles, .skipsPackageDescendants]
        ) else {
            throw FolderImportError.unreadableFolder
        }

        let rootPath = folder.standardizedFileURL.path
        let rootName = folder.lastPathComponent.precomposedStringWithCanonicalMapping
        var sources: [SourceFile] = []
        var totalBytes: Int64 = 0

        for case let fileURL as URL in enumerator {
            let values = try fileURL.resourceValues(forKeys: resourceKeys)
            guard values.isRegularFile == true else { continue }
            let name = fileURL.lastPathComponent.precomposedStringWithCanonicalMapping
            let ext = fileURL.pathExtension.lowercased()
            if isGnc {
                guard ext == "d20" || name.range(
                    of: #"^[0-9]{8}-[가-힣A-Za-z0-9]+-S-[0-9]{2}-[0-9]{7}\.txt$"#,
                    options: [.regularExpression, .caseInsensitive]
                ) != nil else { continue }
            } else if ext != "txt" {
                continue
            }
            let size = Int64(values.fileSize ?? 0)
            totalBytes += size
            if sources.count + 1 > maximumFileCount { throw FolderImportError.tooManyFiles }
            if totalBytes > maximumTotalBytes { throw FolderImportError.tooLarge }

            let fullPath = fileURL.standardizedFileURL.path
            guard fullPath.hasPrefix(rootPath + "/") else { throw FolderImportError.unsafePath }
            let childPath = String(fullPath.dropFirst(rootPath.count + 1))
                .precomposedStringWithCanonicalMapping
            let relativePath = "\(rootName)/\(childPath)"
            sources.append(SourceFile(
                url: fileURL,
                name: name,
                relativePath: relativePath,
                size: size,
                lastModified: (values.contentModificationDate ?? Date()).timeIntervalSince1970 * 1_000
            ))
        }
        guard !sources.isEmpty else { throw FolderImportError.noRecords }
        sources.sort { $0.relativePath.localizedStandardCompare($1.relativePath) == .orderedAscending }

        let sessionId = UUID().uuidString
        let session = sessionDirectory(sessionId)
        let filesDirectory = session.appendingPathComponent("files", isDirectory: true)
        try FileManager.default.createDirectory(at: filesDirectory, withIntermediateDirectories: true)

        do {
            let files = try sources.map { source -> StagedFile in
                let fileId = UUID().uuidString
                let destination = filesDirectory.appendingPathComponent(fileId)
                try coordinatedCopy(from: source.url, to: destination)
                let copiedSize = try destination.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? -1
                guard Int64(copiedSize) == source.size else { throw FolderImportError.copyMismatch }
                return StagedFile(
                    fileId: fileId,
                    name: source.name,
                    relativePath: source.relativePath,
                    size: source.size,
                    lastModified: source.lastModified
                )
            }
            return FolderSelection(sessionId: sessionId, files: files)
        } catch {
            try? FileManager.default.removeItem(at: session)
            throw error
        }
    }

    private func coordinatedCopy(from source: URL, to destination: URL) throws {
        var coordinationError: NSError?
        var copyError: Error?
        NSFileCoordinator().coordinate(readingItemAt: source, options: [], error: &coordinationError) {
            coordinatedURL in
            do {
                try FileManager.default.copyItem(at: coordinatedURL, to: destination)
            } catch {
                copyError = error
            }
        }
        if let coordinationError { throw coordinationError }
        if let copyError { throw copyError }
    }

    private var sessionsRoot: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("itr-folder-sessions", isDirectory: true)
    }

    private func sessionDirectory(_ sessionId: String) -> URL {
        sessionsRoot.appendingPathComponent(sessionId, isDirectory: true)
    }

    private func removeExpiredSessions() {
        let fileManager = FileManager.default
        guard let sessions = try? fileManager.contentsOfDirectory(
            at: sessionsRoot,
            includingPropertiesForKeys: [.contentModificationDateKey],
            options: [.skipsHiddenFiles]
        ) else { return }
        let expiration = Date().addingTimeInterval(-24 * 60 * 60)
        for session in sessions {
            let modifiedAt = try? session.resourceValues(forKeys: [.contentModificationDateKey])
                .contentModificationDate
            if modifiedAt == nil || modifiedAt! < expiration {
                try? fileManager.removeItem(at: session)
            }
        }
    }
}

private func canonicalUUID(_ value: String?) -> String? {
    guard let value, let uuid = UUID(uuidString: value) else { return nil }
    return uuid.uuidString
}

private struct SourceFile {
    let url: URL
    let name: String
    let relativePath: String
    let size: Int64
    let lastModified: Double
}

private struct FolderSelection: Encodable {
    let sessionId: String
    let files: [StagedFile]
}

private struct StagedFile: Encodable {
    let fileId: String
    let name: String
    let relativePath: String
    let size: Int64
    let lastModified: Double
}

private enum FolderImportError: LocalizedError {
    case unreadableFolder
    case noRecords
    case tooManyFiles
    case tooLarge
    case unsafePath
    case copyMismatch

    var errorDescription: String? {
        switch self {
        case .unreadableFolder: return "선택한 폴더를 읽을 수 없습니다"
        case .noRecords: return "선택한 폴더에서 장치에 맞는 운행기록을 찾지 못했습니다"
        case .tooManyFiles: return "운행기록은 최대 2,000개까지 선택할 수 있습니다"
        case .tooLarge: return "운행기록 전체 크기가 512MB를 초과했습니다"
        case .unsafePath: return "선택한 폴더에 안전하지 않은 경로가 있습니다"
        case .copyMismatch: return "운행기록을 준비하는 동안 크기가 변경됐습니다"
        }
    }
}
