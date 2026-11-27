import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, Hint, Icon } from '../../components/ui';
import { formatBytes } from '../../lib/format-bytes';
import type { Network } from '../networks/model';
import { useNetworkTraffic } from '../networks/store';
import { trafficChart } from './traffic-chart';

export function TrafficCard({ network }: { network: Network }) {
  const { t } = useTranslation();
  const gradientId = useId();
  const {
    snapshot,
    freshness,
    download: downloadRate,
    upload: uploadRate,
    points,
  } = useNetworkTraffic(network.id);
  const hasLiveTraffic =
    network.coreState === 'running' &&
    freshness === 'fresh' &&
    downloadRate !== null &&
    uploadRate !== null;
  const rate = (value?: number) => {
    const formatted = formatBytes(value);
    return { ...formatted, unit: formatted.unit ? `${formatted.unit}/s` : '' };
  };
  const download = rate(hasLiveTraffic ? downloadRate : undefined);
  const upload = rate(hasLiveTraffic ? uploadRate : undefined);
  const totalDownload = formatBytes(snapshot ? Number(snapshot.downloadBytes) : undefined);
  const totalUpload = formatBytes(snapshot ? Number(snapshot.uploadBytes) : undefined);
  const chart = hasLiveTraffic ? trafficChart(points) : null;

  return (
    <Card className="traffic-card">
      <div className="card-heading">
        <h2>{t('dashboard.traffic')}</h2>
        {snapshot?.incomplete && (
          <Hint label={t('dashboard.incompleteHint')}>
            <span className="data-status">{t('dashboard.incomplete')}</span>
          </Hint>
        )}
      </div>
      <div className="traffic-body">
        <div className="traffic-stats">
          <div className="traffic-stat">
            <span className="metric-label">
              <Icon name="arrow_downward" />
              {t('dashboard.download')}
            </span>
            <span className="metric-value">
              {download.value}
              <span>{download.unit}</span>
            </span>
            <dl className="traffic-total" aria-label={t('dashboard.totalDownload')}>
              <dt>
                <Hint label={t('dashboard.trafficTotalsHint')}>
                  <span>{t('dashboard.totalTraffic')}</span>
                </Hint>
              </dt>
              <dd>
                {totalDownload.value}
                {totalDownload.unit && <span>{totalDownload.unit}</span>}
              </dd>
            </dl>
          </div>
          <div className="traffic-stat traffic-stat--upload">
            <span className="metric-label">
              <Icon name="arrow_upward" />
              {t('dashboard.upload')}
            </span>
            <span className="metric-value">
              {upload.value}
              <span>{upload.unit}</span>
            </span>
            <dl className="traffic-total" aria-label={t('dashboard.totalUpload')}>
              <dt>
                <Hint label={t('dashboard.trafficTotalsHint')}>
                  <span>{t('dashboard.totalTraffic')}</span>
                </Hint>
              </dt>
              <dd>
                {totalUpload.value}
                {totalUpload.unit && <span>{totalUpload.unit}</span>}
              </dd>
            </dl>
          </div>
        </div>
        <div className={chart ? 'traffic-trend' : 'traffic-trend traffic-trend--empty'}>
          <div className="traffic-trend-heading">
            <span className="chart-unit" aria-hidden="true">
              {chart?.axis.unit}
            </span>
            <span className="trend-period">{t('dashboard.lastMinute')}</span>
            <div className="chart-legend">
              <span>
                <i />
                {t('dashboard.download')}
              </span>
              <span>
                <i />
                {t('dashboard.upload')}
              </span>
            </div>
          </div>
          <div className="traffic-chart">
            <div className="chart-scale" aria-hidden="true">
              {chart?.axis.ticks.map((tick, index) => (
                <span key={index}>{tick}</span>
              ))}
            </div>
            <svg
              viewBox="0 0 600 144"
              preserveAspectRatio="none"
              role={chart ? 'img' : undefined}
              aria-hidden={chart ? undefined : true}
              aria-label={
                chart
                  ? t('dashboard.chartLabel', {
                      name: network.alias,
                      upload: `${upload.value} ${upload.unit}`,
                      download: `${download.value} ${download.unit}`,
                    })
                  : undefined
              }
            >
              {chart && (
                <g aria-hidden="true">
                  <defs>
                    <linearGradient id={`${gradientId}-download`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--md-sys-color-primary)" stopOpacity=".18" />
                      <stop
                        offset="100%"
                        stopColor="var(--md-sys-color-primary)"
                        stopOpacity=".01"
                      />
                    </linearGradient>
                    <linearGradient id={`${gradientId}-upload`} x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="0%"
                        stopColor="var(--md-sys-color-tertiary)"
                        stopOpacity=".10"
                      />
                      <stop
                        offset="100%"
                        stopColor="var(--md-sys-color-tertiary)"
                        stopOpacity="0"
                      />
                    </linearGradient>
                  </defs>
                  {chart.areas.download.map((path, index) => (
                    <path
                      key={`download-${index}`}
                      d={path}
                      fill={`url(#${gradientId}-download)`}
                    />
                  ))}
                  {chart.areas.upload.map((path, index) => (
                    <path key={`upload-${index}`} d={path} fill={`url(#${gradientId}-upload)`} />
                  ))}
                </g>
              )}
              {[12, 74, 136].map((y) => (
                <line key={y} x1="0" y1={y} x2="600" y2={y} className="chart-grid" />
              ))}
              {chart && (
                <>
                  {chart.download.map((path, index) => (
                    <path key={index} d={path} className="chart-line chart-line--download" />
                  ))}
                  {chart.upload.map((path, index) => (
                    <path key={index} d={path} className="chart-line chart-line--upload" />
                  ))}
                </>
              )}
            </svg>
          </div>
          <div className="chart-time" aria-hidden="true">
            <span>{t('dashboard.sixtyAgo')}</span>
            <span>{t('dashboard.thirtyAgo')}</span>
            <span>{t('dashboard.now')}</span>
          </div>
        </div>
      </div>
    </Card>
  );
}
