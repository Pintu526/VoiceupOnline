GauPoints P0 transactional integration (development/disposable only)

Files: 01-activate.sql, 02-transactional-tests.sql, run-integration.ps1

Run from the extracted folder with:
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\run-integration.ps1

The runner clones the disposable PostgreSQL database into gp_p0_integration_fixture, activates the test campaign in a committed transaction, runs award/referral/round tests in a rollback transaction, and drops the clone. It refuses to overwrite an existing test database. No application source/migrations modified.

Not a full P0 certification: UI and live workflow integration remain pending.
