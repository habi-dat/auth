-- Failed events replaced by a fresh event via "Retry failed LDAP syncs".
ALTER TYPE "SyncStatus" ADD VALUE 'SUPERSEDED';
