# Stow SLA Tracker

A browser-based tool for analyzing warehouse stow SLA performance using inbound trip data and CM site mapping files.

## Features

- Upload inbound trip data in `.xlsx`, `.xls`, or `.csv` format.
- Upload a CM site mapping file containing **Site Code**, **CM**, and **City**.
- View performance at City, CM, and Site levels.
- Review day-wise Stow SLA performance and the 3-day average.
- Identify outlier sites using configurable thresholds.
- Drill down from sites to VRID-level details.
- Export individual views or download a consolidated Excel workbook containing all views.

## Stow SLA logic

The application includes the following SLA rules in its glossary:

- **DG (AMB, HAZ, TRP):** 270 minutes for the first 1,500 units, including 60 minutes unloading time, plus 60 minutes for every additional 500 units beyond 1,500.
- **Non-DG (CHL & FRZ):** 120 minutes stowing time + 30 minutes unloading time (150 minutes total), irrespective of quantity.
- **Peak hours:** 06:00–10:00 and 18:00–22:00. For arrivals during these windows, the SLA clock starts after the peak window ends.
- **Stow SLA Met %:** (SLA Met Quantity ÷ Receive Quantity) × 100.

Refer to the in-app **Stow SLA rules & formula** glossary for the displayed definitions.

## Run the application

This is a standalone browser application.

1. Download or clone this repository.
2. Open `dist/index.html` in a modern web browser.
3. Upload the inbound trip data file and CM site mapping file.
4. Select **Generate Views** to view the analysis.
5. Use the export buttons to download Excel reports.

No installation or build step is required for the standalone browser version.

## Input files

### 1. Inbound trip data

Upload an Excel or CSV file containing the inbound trip fields used by the application, such as:

- `destination_warehouse_id`
- `hub_type`
- `receive_quantity`
- `stow_quantity`
- `sla_met_quantity`
- `reconcile_date`

The exact expected headers should match the data format used by the tool.

### 2. CM site mapping

Upload an Excel or CSV file with these columns:

- `Site Code`
- `CM`
- `City`

## Repository structure

```text
stow-sla-tracker/
├── .gitignore
├── manifest.json
├── README.md
└── dist/
    ├── index.html
    ├── main.js
    ├── style.css
    ├── aki-sdk.js
    ├── libs/
    └── ui/
```

## Notes

- Use representative or anonymized files when demonstrating the tool.
- Do not commit confidential operational data, customer information, credentials, or proprietary source files.
- The application was originally packaged as an Aki app and also supports standalone browser use, as described in its manifest.
