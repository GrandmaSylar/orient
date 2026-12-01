# Changelog

All notable changes to the Orient Fees Tracker system are documented below in plain, simple language.

---

## [1.3.0] - 2026-12-01

### Added & Improved
* **Unique Receipt Numbers & Anti-Duplicate Watermarks:** Added subtle, clear receipt reference numbers (`REC-...`) and copy status badges (`ORIGINAL • COPY #1` / `REPRINT • COPY #N`) to all standard and thermal receipts, with automatic `DUPLICATE` watermarks on reprints.
* **Distinct Payment & Generation Timestamps:** Receipts now show the exact original **Payment Date & Time** separately from the **Receipt Generated Date & Time** and the name of the user who printed it.
* **Receipt Generation History Tracking:** Added per-transaction print history logging (`receipt_generations` table and audit logs) with a **Prints** count badge, live reprint warnings in the preview modal, and a dedicated history viewer accessible from both **Transaction History** and **Student Profiles**.
* **DEV Transaction Recovery & Corrections:** Added `DEV`-only tools in **Transaction History & Voids** to **undo voided transactions**, **correct past transactions** (student, product, term, amount, payment date/time, depositor, narration, and snapshots), and inspect a full before/after adjustment log—all requiring a mandatory reason.
* **Transaction Search & All-Dates Filter:** Added a search bar (by receipt number, student name, ID, or depositor) and an **All Dates** toggle to **Transaction History & Voids**.
* **Cleaner Number Inputs:** Removed browser spinner rollers from all numeric input fields across the app.

---

## [1.2.2] - 2026-11-05

### Maintenance & Production Release
* **Version Bump & Production Bundle:** Prepared and verified production distribution bundle and release build configurations.

---

## [1.2.1] - 2026-10-01

### Added & Improved
* **Compact Daily Report Layout:** Restructured daily collection ledger reports into single consolidated tables per fee category with inline class banner rows, drastically reducing font sizes, line spacing, and total printable page count.
* **Top-Aligned Header & Single-Line Meta Bar:** Combined title, academic year, term, and date details into a space-saving horizontal header bar with compact logo sizing.
* **Seamless Multi-Page Table Flows:** Optimized page break rules to break cleanly across individual table rows without dropping large empty white spaces at page bottoms.

---

## [1.2.0] - 2026-08-27

### Added
* **Live Layout Adjustments:** Added a styling toolbar inside all receipt and report preview windows. You can now use a slider or type in a size directly to change font size, and use a checkbox to toggle extra bold text.
* **Instant Preview Updates:** The print preview screen now redraws instantly and smoothly as you adjust the sizing or bold settings.
* **Centered-Top Receipt Alignment:** Receipts are now centered horizontally on paper while starting at the very top of the page vertically, removing unwanted white space.
* **Standardized Receipt History:** Printing past receipts from student profiles now opens the same layout preview screen with sizing and bold toggles instead of printing instantly.

---

## [1.1.0] - 2026-08-25

### Added
* **Database Connection Indicator:** Added a visual connection status symbol at the top of the app to show if the database is connected and measure its signal speed.
* **Automated Data Backups:** Added a system script that automatically sets up a daily backup of your database records on Windows to prevent data loss.
* **Bulk Student Uploads:** Added support for importing student list spreadsheets directly into the database, eliminating the need to type them one-by-one.
* **Internal Security Scrambling:** Added automatic code scrambling to protect system security and license configuration settings when building final release packages.
