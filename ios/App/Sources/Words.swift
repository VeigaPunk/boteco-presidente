import Foundation

/// The shell's few words, in the language the page chose ('en' or 'pt'), or Portuguese when the phone is in Portuguese
/// and nothing was chosen (English otherwise), as on Android (res/values-pt and res/values). Everything else the player
/// reads comes from the game's src/i18n.js.
enum Words {
    static let langKey = "boteco.shell.lang"

    private static var portuguese: Bool {
        if let saved = UserDefaults.standard.string(forKey: langKey), saved == "en" || saved == "pt" {
            return saved == "pt"
        }
        return Locale.preferredLanguages.first?.lowercased().hasPrefix("pt") ?? false
    }

    static func setLang(_ lang: String) {
        guard lang == "en" || lang == "pt" else { return }
        UserDefaults.standard.set(lang, forKey: langKey)
    }

    private static func pick(_ pt: String, _ en: String) -> String { portuguese ? pt : en }

    static var shareTitle: String { pick("Convidar para a mesa", "Invite to the table") }
    static var badInvite: String { pick("Esse convite não tem um código de sala válido.", "That invite link has no valid room code.") }
    static var switchText: String { pick("Você sai da mesa em que está agora.", "This leaves the table you are at now.") }
    static var join: String { pick("Entrar", "Join") }
    static var stay: String { pick("Ficar", "Stay") }
    static var noApp: String { pick("Nenhum aplicativo abre esse link.", "No app can open this link.") }
    static var notLoaded: String { pick("O jogo não carregou.", "The game did not load.") }
    static var retry: String { pick("Tentar de novo", "Retry") }
    static func switchTitle(_ code: String) -> String { pick("Entrar na mesa \(code)?", "Join table \(code)?") }
}
