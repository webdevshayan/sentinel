/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["postgres", "@libsql/client", "ws"],
};

export default nextConfig;
