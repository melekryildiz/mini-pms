'use client';

import Link from 'next/link';
import { useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { can } from '@/lib/permissions';
import type { AppRole } from '@/types/auth';
import type { UnitNavigationNode } from '@/types/resources';
import { TopologyBrowser } from '@/components/topology/topology-browser';
import { DeleteConfirmation, SuccessNotice } from './resource-feedback';
export function UnitsManager({
  roles,
  successMessage,
}: {
  roles: AppRole[];
  successMessage?: string;
}) {
  const [treeVersion, setTreeVersion] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<UnitNavigationNode | null>(
    null,
  );

  async function remove(unit: UnitNavigationNode) {
    await apiClient(`/units/${unit.id}`, { method: 'DELETE' });
    setTreeVersion((version) => version + 1);
  }

  return (
    <section className="resource-page">
      {successMessage && (
        <SuccessNotice key={successMessage} message={successMessage} />
      )}
      <TopologyBrowser
        key={treeVersion}
        listLabel={can(roles, 'resource:create') ? undefined : 'İzleme'}
        listActions={
          can(roles, 'resource:create') && (
            <Link className="primary-action" href="/units/new">
              <span aria-hidden="true">+</span> Yeni birim
            </Link>
          )
        }
        renderActions={(unit) => (
          <div className="row-actions">
            {can(roles, 'resource:update') && (
              <Link
                className="table-button"
                href={`/units/${encodeURIComponent(unit.id)}/edit`}
              >
                Düzenle
              </Link>
            )}
            {can(roles, 'resource:delete') && (
              <button
                className="table-button danger"
                onClick={() => setPendingDelete(unit)}
                type="button"
              >
                <span className="delete-icon" aria-hidden="true" /> Sil
              </button>
            )}
          </div>
        )}
      />

      {pendingDelete && (
        <DeleteConfirmation
          description={`${pendingDelete.name} birimi silinecek.`}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => remove(pendingDelete)}
        />
      )}
    </section>
  );
}
