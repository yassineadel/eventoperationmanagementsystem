-- Console section for the policies and contact page editor, switched on per admin like the others
ALTER TYPE "AdminPermission" ADD VALUE IF NOT EXISTS 'SITE_PAGES';
