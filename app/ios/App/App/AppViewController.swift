import Capacitor

final class AppViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ItrFolderPickerPlugin())
        bridge?.registerPluginInstance(SecureTokenPlugin())
    }
}
