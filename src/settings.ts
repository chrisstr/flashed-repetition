import { type App, PluginSettingTab, Setting } from 'obsidian';
import type FlashedRepetitionPlugin from './main.ts';
import { DEFAULT_SETTINGS } from './store.ts';

export class FlashedSettingTab extends PluginSettingTab {
	private readonly plugin: FlashedRepetitionPlugin;

	constructor(app: App, plugin: FlashedRepetitionPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	override display(): void {
		const { containerEl } = this;
		const settings = this.plugin.data.settings;
		containerEl.empty();

		new Setting(containerEl)
			.setName('Neue Karten pro Tag')
			.setDesc('Wie viele noch nie gelernte Karten pro Tag dazukommen (über alle Ordner).')
			.addText((text) =>
				text
					.setPlaceholder(String(DEFAULT_SETTINGS.newPerDay))
					.setValue(String(settings.newPerDay))
					.onChange(async (value) => {
						const n = Number.parseInt(value, 10);
						if (!Number.isFinite(n) || n < 0) return;
						settings.newPerDay = n;
						await this.plugin.saveNow();
					}),
			);

		new Setting(containerEl)
			.setName('Ziel-Behaltensquote')
			.setDesc(
				'Wie sicher du dich an eine Karte erinnern sollst, wenn sie fällig wird. ' +
					'Höher = öfter wiederholen. 90 % ist ein guter Standard.',
			)
			.addSlider((slider) =>
				slider
					.setLimits(80, 97, 1)
					.setValue(Math.round(settings.desiredRetention * 100))
					.setDynamicTooltip()
					.onChange(async (value) => {
						settings.desiredRetention = value / 100;
						await this.plugin.rebuildScheduler();
						await this.plugin.saveNow();
					}),
			);

		containerEl.createEl('h3', { text: 'So schreibst du Karten' });
		const help = containerEl.createDiv({ cls: 'flashed-settings-help' });
		help.createEl('pre', {
			text: '> [!card]- Hauptstadt von Frankreich?\n> Paris',
		});
		help.createEl('p', {
			text:
				'Die Überschrift des Callouts ist die Frage, der Inhalt die Antwort. ' +
				'Der Befehl „Karteikarte einfügen / Auswahl umwandeln" (am besten mit Tastenkürzel) macht das für dich – ' +
				'auch aus markierten Zeilen der Form „Frage :: Antwort". Jeder Ordner und jede Notiz ist automatisch ein Deck.',
		});
	}
}
