# Samlingsfaktura och samlingspåminnelse för Accounted

**En påminnelse per kund, inte en per faktura.** Har en kund fyra förfallna fakturor får de i dag fyra mejl och fyra avgifter. Här samlas allt i ett dokument med eget löpnummer, en tydlig summering, betalningsuppgifter och Swish-QR, och påminnelseavgiften bokförs rätt.

![Demo: från översikt till färdigt dokument](docs/demo.gif)

[Se videon i full kvalitet (mp4)](docs/demo.mp4) · [Exempel-PDF](docs/example-reminder.pdf)

## Dokumentet

Följer Accounteds egen fakturamall: logotyp eller bolagsnamn, datum, avsändare och mottagare i tre kolumner, tabell med dagar förfallen och ränta per faktura, summering, och en grå betalningsruta längst ned med Bankgiro, Swish, IBAN, BIC, meddelande och Swish-QR. Färger, sidhuvud och sidfot hämtas från bolagets fakturainställningar. Är dokumentet långt hamnar betalningsrutan på sista sidan, med löpande sidhuvud på sidorna före.

<img src="docs/invoice.png" alt="Samlingspåminnelse som PDF" width="560">

## Granska innan något skapas

Välj kund, se exakt vad som ingår, och bestäm **för just det här dokumentet**: en avgift per dokument, en per förfallen faktura eller ingen, och vilken ränta som ska debiteras. Summan uppdateras direkt och är den som hamnar i PDF:en.

| Översikt per kund | Granska och välj |
| --- | --- |
| ![Översikt](docs/overview.png) | ![Granska](docs/review.png) |

| Avgift och ränta per dokument | Historik |
| --- | --- |
| ![Avgift och ränta](docs/fee-and-interest.png) | ![Historik](docs/history.png) |

## Två former

Bidraget finns i två former, eftersom hostade Accounted inte kan installera tillägg:

| | Plugin (`plugin/`) | Lite-app (`lite/`) |
| --- | --- | --- |
| För vem | Självhostat Accounted, eller att slå på i Accounted | Hostade och självhostade Accounted, idag |
| Hur | Tillägg med egen arbetsyta i Accounted | Lokal app, noll beroenden, bara Node 18+ |
| Loggan | Hämtas från bolagets inställningar | Ladda upp eller ange bildadress (finns inte i API:t) |
| Löpnummer | Utan hål, allokeras i databasen | Lokal räknare |
| Skicka | Mejlar PDF:en och arkiverar den | Du bifogar PDF:en själv |
| Påminnelselogg | Skriver `invoice_reminders` (ingen dubbel påminnelse från kärnan) | Kan inte |

## Det här gör de

- Samlingsfaktura (alla öppna) eller samlingspåminnelse (förfallna krävs, ej förfallna listas), per kund och valuta.
- **Val per dokument** för avgift (en per dokument, en per förfallen faktura, ingen) och om dröjsmålsränta ska debiteras. Standard kommer från inställningarna. Kund markerad som avgiftsfri får aldrig avgift. Konsumentavgift tak 60 kr.
- **Faktura-PDF i Accounteds egen design:** logotyp eller bolagsnamn, tre kolumner (datum, från, till), tabell, summering och en grå betalningsruta med Bankgiro, Swish, IBAN, BIC, meddelande och Swish-QR. Färger, sidhuvud och sidfot följer bolagets fakturainställningar. Sidnummer "Sida n / N", betalningsrutan sist.
- Avgiften bokförs 1510 debet / 3990 kredit, bara när du bekräftar, och PDF:en arkiveras som underlag.
- Skydd mot inaktuella utskick (fingeravtryck) och dubbletter inom 24 timmar.
- Demoläge i lite-appen utan konto eller nyckel.

## Kom igång

Lite-appen (kräver Node 18 eller nyare, inga paket):

```bash
cd lite
npm start
```

Öppna http://localhost:5174. Prova **Demoläge**, eller ange adress och API-nyckel (Accounted, Inställningar, API) för att koppla mot ditt bolag. Nyckeln skrivs i appens formulär, lagras bara i minnet och skickas bara till adressen du angav.

```bash
cd lite && npm test    # 43 tester mot en låtsas-Accounted
```

Pluginet: se [plugin/README.md](plugin/README.md).

## Vad som är verifierat, och vad som inte är det

Verifierat:

- Läsning från ett riktigt hostat Accounted-konto och ett självhostat (fakturor, kunder, bolag, betalningsuppgifter, fakturainställningar), samt förhandsgranskning av PDF.
- Swish-QR avkodad ur PDF:en: rätt nummer, belopp och referens. QR-koden ligger på sista sidan även för långa dokument.
- Bokning av avgift och arkivering via de exakta verktygsanropen, gjorda för hand i ett testbolag och stornerade.
- Pluginet installerat på en självhostad instans (staging och produktion), migrationerna körda, 110 enhetstester gröna, lint och typkontroll rena.

Inte verifierat:

- Att skapa ett dokument och bokföra avgiften genom appen eller pluginet i ett riktigt bolag. Inget riktigt bokfördes under utvecklingen.
- Mejlutskick från pluginet till en riktig kund.
- Att skanna Swish-QR med Swish-appen (avkodad och kontrollerad i kod).
- Pluginets `pg`-tester mot en riktig Supabase-avbild.

## Säkerhet

- Appen lyssnar bara på 127.0.0.1. Ändrande anrop kräver en egen header och samma ursprung.
- Inga hemligheter, kunddata eller riktiga bolagsuppgifter finns i repot. Testdata är påhittad.

## Licens

AGPL-3.0, samma som Accounted. Se [LICENSE](LICENSE).
