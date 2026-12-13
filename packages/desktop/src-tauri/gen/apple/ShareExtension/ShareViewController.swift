// The extension's principal class (`NSExtensionPrincipalClass`): hosts the
// SwiftUI share sheet and ends the request when it is sent or cancelled.

import SwiftUI
import UIKit

final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()

        let model = ShareModel(
            items: extensionContext?.inputItems as? [NSExtensionItem] ?? [],
            complete: { [weak self] in
                self?.extensionContext?.completeRequest(returningItems: [])
            },
            cancel: { [weak self] in
                self?.extensionContext?.cancelRequest(
                    withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError)
                )
            }
        )
        let host = UIHostingController(rootView: ShareView(model: model))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }
}
