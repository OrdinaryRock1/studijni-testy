# Studijní testy

Aplikace pro procvičování testů s výběrem odpovědi. Běží celá v prohlížeči: nemá server,
přihlášení ani sledování. Testy i výsledky jsou uložené jen v tomto prohlížeči; vymazáním dat
webu zmizí, proto si je zálohujte. Nahrávejte jen materiály, které smíte používat.

## 1. Připravte screenshoty

Každá otázka je jeden obrázek (PNG, JPG nebo WEBP). Možnosti musí být vidět přímo v obrázku,
aplikace pod ním zobrazí jen tlačítka A, B, C, D…

Číslo otázky se pozná z názvu souboru:

| Název                                     | Význam                                |
| ----------------------------------------- | ------------------------------------- |
| `01.png`, `1.jpg`                         | otázka 1                              |
| `otazka-01.png`, `uloha_1.png`, `q-1.png` | otázka 1                              |
| `text_24-28.png`                          | společné zadání k otázkám 24–28       |
| `text_24-28_2.png`                        | druhý obrázek téhož společného zadání |

Soubory s jinými názvy (třeba `Screenshot 2026-01-01.png`) aplikace nepřiřadí; druh a číslo jim
nastavíte ručně.

## 2. Vytvořte test

1. V **Katalogu** zvolte **Vytvořit test** a nahrajte všechny obrázky naráz.
2. Vyplňte název, počet možností, oddíly (rozsah otázek a čas) a bodování.
3. Otázky se dvěma odpověďmi z různých skupin (např. A–D a E–H) zapište do pole
   _Čísla otázek_, např. `7-9`.
4. V náhledu zkontrolujte, že má každý obrázek správné číslo, a opravte chyby.
5. Zadejte správné odpovědi klikáním, nebo vložte text `1A 2C 3B` (u dvojice `7AE`). Odpovědi
   zůstávají u obrázků: když potom čísla změníte, vložte text znovu.
6. Projděte upozornění a zvolte **Uložit test**.

Rozepsaný test se ukládá průběžně. Dokud chybí odpovědi nebo údaje, nejde spustit. Uložený test
už upravit nejde.

## 3. Nahrajte hotové testy ze ZIPu

V **Katalogu** zvolte **Nahrát ZIP** a vyberte jeden nebo víc souborů; na počítači je můžete na
stránku i přetáhnout. Jeden ZIP je jeden test: `test.json`, `answer-key.json` a obrázky, v kořeni
ZIPu nebo v jedné složce.

- Soubory se zpracují po jednom (podle názvu) a každý se ověří a uloží samostatně. Z vadného ZIPu
  se neuloží nic a ostatní to nezdrží. Limit velikosti (110 MB, po rozbalení 100 MB) platí pro
  každý ZIP zvlášť.
- Když test se stejným ID už v prohlížeči je, aplikace se zeptá, zda ho nahradit, nebo přeskočit;
  volbu jde použít pro všechny další shody. Test s rozpracovaným pokusem nenahradí. Pokusy a
  výsledky se nikdy nemažou.
- Zbývající soubory jde během nahrávání zrušit, už uložené testy zůstanou. Když v prohlížeči
  dojde místo, nahrávání se zastaví a aplikace vypíše, co se nenahrálo.

## Zálohování a přenos

- **Test:** na jeho stránce _Exportovat do ZIPu_, zpět přes _Nahrát ZIP_ v katalogu. ZIP obsahuje
  i správné odpovědi.
- **Výsledky:** v _Nastavení_ stáhněte zálohu. Testy v ní nejsou.
- Rozepsané testy zálohovat nejde.

## Známá omezení

- Po obnovení stránky uprostřed ukládání se může na okamžik ukázat, že je pokus otevřený v jiné
  záložce.
- Při otevírání rozepsaného testu se rada zavřít jinou záložku zobrazuje, i když ho žádná jiná
  otevřený nemá.
- Záloha stažená hned po odchodu z pokusu nemusí obsahovat poslední naměřený čas na otázku.
- Když během „Dokončuji ukládání…“ přejdete na jinou stránku, výsledek mazání se už neukáže. Pokud
  přitom otevřete právě zahazovaný pokus, zahození se neprovede a je potřeba ho zopakovat.
- Kdyby se ukládání nikdy nedokončilo, hláška „Dokončuji ukládání…“ zůstane, dokud stránku
  neobnovíte.
- V prohlížeči bez Web Locks nejde pokus spustit. Už uložený rozpracovaný pokus (například ze
  zálohy) se po „Zkusit znovu“ otevře bez ochrany před druhou záložkou.

## Vývoj

```
npm ci
npm run dev        # vývojový server
npm test           # jednotkové testy
npm run build      # sestavení do dist/ včetně kontroly, že neobsahuje žádné testy
npm run test:e2e   # testy v Edge a Firefoxu (jednou: npx playwright install firefox)
```

## Nasazení

Po pushi do `main` spustí GitHub Actions kontroly, sestaví web a nasadí ho na GitHub Pages
(v nastavení repozitáře musí být _Pages → Source: GitHub Actions_). Web očekává adresu
`/studijni-testy/`; pro repozitář s jiným názvem upravte `base` ve `vite.config.ts`.
